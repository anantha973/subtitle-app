"""
Phase 3: Optimized 100% Local German-to-English Live Subtitle Server
Target hardware: Apple Silicon Mac (M1–M5, 16 GB RAM), Python 3.13.

Key Phase 3 Upgrades:
  1. Selectable Local German STT Engines (live-switchable via WS JSON config):
     - "parakeet": mlx-community/parakeet-tdt-0.6b-v3 (~80–150 ms, no 30s padding)
     - "whisper-q4": mlx-community/whisper-large-v3-turbo-q4 (~2x faster, glossary prompt)
     - "whisper-fp16": mlx-community/whisper-large-v3-turbo (original FP16 baseline)
  2. Dual-Mode German -> English Translation:
     - "opus" (default): Helsinki-NLP/opus-mt-de-en (~30 ms CPU) hardened against
       1-word MarianMT hallucinations and rolling-context prefix leaks
     - "mlx-llm" (optional): mlx-community/Qwen2.5-3B-Instruct-4bit via mlx-lm
       for idiomatic finalized translation with 2-3 lines of dialogue + glossary context
       (while keeping instant 30 ms opus-mt for live subtitle_draft!)
  3. Energy-Valley Speech Segmenter (Zero Overlap Tail):
     - 224 ms pre-roll, 192 ms early micro-pause split (>= 2.8 s), 288 ms silence flush
     - 6.0 s hard cap with 384 ms backward RMS energy-valley cut (zero word doubling)
  4. Preemptive asyncio.PriorityQueue:
     - Finalized utterances (priority=0) jump ahead of and cancel stale drafts (priority=1)
     - Live drafts throttled to ~1.45 s and skipped whenever worker is busy
  5. Live Glossary / initial_prompt + Structured JSONL Telemetry (logs/session_*.jsonl)
"""

from __future__ import annotations

import asyncio
import gc
import json
import logging
import os
import re
import tempfile
import time
import wave
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import mlx.core as mx
import mlx_whisper
import numpy as np
import torch
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from silero_vad import load_silero_vad
from transformers import MarianMTModel, MarianTokenizer

try:
    from parakeet_mlx import from_pretrained as parakeet_from_pretrained

    HAS_PARAKEET = True
except ImportError:
    parakeet_from_pretrained = None
    HAS_PARAKEET = False

try:
    from parakeet_mlx import DecodingConfig as ParakeetDecodingConfig
    from parakeet_mlx.audio import get_logmel as parakeet_get_logmel
except ImportError:
    ParakeetDecodingConfig = None
    parakeet_get_logmel = None

try:
    from mlx_lm import generate as mlx_lm_generate
    from mlx_lm import load as mlx_lm_load

    try:
        from mlx_lm.sample_utils import make_sampler as mlx_make_sampler
    except ImportError:
        mlx_make_sampler = None

    HAS_MLX_LM = True
except ImportError:
    mlx_lm_generate = None
    mlx_lm_load = None
    mlx_make_sampler = None
    HAS_MLX_LM = False

# ---------------------------------------------------------------------------
# Logging Configuration
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("local-subtitle-server")

# ---------------------------------------------------------------------------
# Audio, VAD & Energy-Valley Segmentation Constants
# ---------------------------------------------------------------------------
SAMPLE_RATE = 16_000
VAD_FRAME_SAMPLES = 512  # Exactly 32 ms at 16 kHz (Silero VAD v5)
FRAME_DURATION_MS = (VAD_FRAME_SAMPLES / SAMPLE_RATE) * 1000.0  # 32.0 ms

VAD_THRESHOLD = 0.50                  # Balanced for anime/video with background music
PRE_SPEECH_FRAMES = 7                 # 7 * 32 ms = 224 ms pre-roll ring buffer
SILENCE_FLUSH_FRAMES = 9              # 9 * 32 ms = 288 ms trailing silence flush
EARLY_SPLIT_MIN_FRAMES = 88           # 88 * 32 ms = 2.82 s speech before early split
EARLY_SPLIT_SILENCE_FRAMES = 6        # 6 * 32 ms = 192 ms (strictly > German plosive gap)
MIN_SPEECH_MS = 320.0                 # Ignore brief clicks/breaths under 320 ms
MIN_SPEECH_SAMPLES = int((MIN_SPEECH_MS / 1000.0) * SAMPLE_RATE)

MAX_SPEECH_SECONDS = 6.0              # Responsive cap without mid-clause fragmentation
MAX_SPEECH_FRAMES = int((MAX_SPEECH_SECONDS * 1000.0) / FRAME_DURATION_MS)  # 187 frames
ENERGY_VALLEY_BACKTRACK_FRAMES = 12   # Search last 384 ms for lowest-RMS split point

DRAFT_MIN_FRAMES = 24                 # Wait >= 768 ms of speech before first draft
DRAFT_INTERVAL_FRAMES = 45            # Emit live draft every ~1.44 s when worker idle

# Model Repositories
PARAKEET_REPO = "mlx-community/parakeet-tdt-0.6b-v3"
WHISPER_Q4_REPO = "mlx-community/whisper-large-v3-turbo-q4"
WHISPER_FP16_REPO = "mlx-community/whisper-large-v3-turbo"
OPUS_MT_REPO = "Helsinki-NLP/opus-mt-de-en"
MLX_LLM_REPO = "mlx-community/Qwen2.5-3B-Instruct-4bit"

VALID_STT_ENGINES = {"parakeet", "whisper-q4", "whisper-fp16"}
VALID_MT_ENGINES = {"opus", "mlx-llm"}

DEFAULT_STT_ENGINE = os.environ.get(
    "SUBTITLE_STT_ENGINE", "parakeet" if HAS_PARAKEET else "whisper-q4"
)
if DEFAULT_STT_ENGINE not in VALID_STT_ENGINES:
    DEFAULT_STT_ENGINE = "whisper-q4"

DEFAULT_MT_ENGINE = os.environ.get("SUBTITLE_MT_ENGINE", "opus")
if DEFAULT_MT_ENGINE not in VALID_MT_ENGINES:
    DEFAULT_MT_ENGINE = "opus"

BASE_DIR = Path(__file__).resolve().parent
STATIC_INDEX_PATH = BASE_DIR / "static" / "index.html"
LOGS_DIR = BASE_DIR / "logs"

# PriorityQueue constants (lower integer = higher priority)
PRIORITY_FINAL = 0
PRIORITY_DRAFT = 1

# ---------------------------------------------------------------------------
# German STT Hallucination & Noise Filters
# ---------------------------------------------------------------------------
HALLUCINATION_EXACT: set[str] = {
    "vielen dank",
    "vielen dank fürs zuschauen",
    "vielen dank für das zuschauen",
    "vielen dank für's zuschauen",
    "danke fürs zuschauen",
    "danke für's zuschauen",
    "danke für das zuschauen",
    "vielen dank für ihre aufmerksamkeit",
    "danke für ihre aufmerksamkeit",
    "vielen dank fürs zuhören",
    "danke fürs zuhören",
    "bis zum nächsten mal",
    "tschüss",
    "untertitel",
    "untertitelung",
    "musik",
    "applaus",
    "gelächter",
    "stille",
    "ende",
    "abspann",
    "fortsetzung folgt",
    "ja",
    "hm",
    "hmm",
    "äh",
    "ähm",
    "oh",
    "ah",
}

HALLUCINATION_SUBSTRINGS: tuple[str, ...] = (
    "vielen dank fürs zuschauen",
    "vielen dank für's zuschauen",
    "danke fürs zuschauen",
    "danke für's zuschauen",
    "untertitel von",
    "untertitel der",
    "untertitel im auftrag",
    "untertitelung",
    "amara.org",
    "abonniert meinen kanal",
    "abonniere den kanal",
    "kanal abonnieren",
    "glocke aktivieren",
    "copyright",
    "redaktion:",
    "kamera:",
    "schnitt:",
    "ton:",
    "www.",
    "http://",
    "https://",
)

BRACKETED_NOISE_RE = re.compile(r"[\[\(（【][^\]\)）】]{1,40}[\]\)）】]")
MUSIC_SYMBOL_RE = re.compile(r"[♪♫♬♩★☆►▶]")
MULTISPACE_RE = re.compile(r"\s+")
SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.;:!?])")
ALNUM_RE = re.compile(r"[A-Za-zÄÖÜäöüß0-9]")
WORD_TOKEN_RE = re.compile(r"[A-Za-zÄÖÜäöüß0-9]+")
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


def clean_german_text(raw_text: str) -> str:
    """Normalize German transcription text and strip bracketed sound/music markers."""
    text = MUSIC_SYMBOL_RE.sub("", raw_text)
    text = BRACKETED_NOISE_RE.sub("", text)
    text = MULTISPACE_RE.sub(" ", text).strip()
    text = SPACE_BEFORE_PUNCT_RE.sub(r"\1", text)
    text = re.sub(r"^[,.;:\-–—\s]+", "", text).strip()
    return text


def is_hallucination(text: str) -> tuple[bool, str]:
    """Reject empty outputs, punctuation-only strings, Whisper boilerplate, and word loops."""
    if not text:
        return True, "empty"

    if len(ALNUM_RE.findall(text)) < 2:
        return True, "punctuation_only"

    normalized = text.lower().strip()
    stripped_punct = re.sub(r"[^\wäöüß\s']", "", normalized).strip()

    if not stripped_punct:
        return True, "empty_after_punct_strip"

    if stripped_punct in HALLUCINATION_EXACT:
        return True, f"exact_match:{stripped_punct}"

    for phrase in HALLUCINATION_SUBSTRINGS:
        if phrase in normalized:
            return True, f"substring:{phrase}"

    words = WORD_TOKEN_RE.findall(normalized)
    if not words:
        return True, "no_words"

    # Reject 3+ identical consecutive words
    consecutive = 1
    for i in range(1, len(words)):
        if words[i] == words[i - 1]:
            consecutive += 1
            if consecutive >= 3:
                return True, f"consecutive_repeat:{words[i]}"
        else:
            consecutive = 1

    # Reject utterances dominated by a single repeated word
    if len(words) >= 4:
        most_common_count = max(words.count(w) for w in set(words))
        if most_common_count / len(words) >= 0.70:
            return True, "dominant_word_repeat"

    # Reject repeated 2-word or 3-word loops
    for n in (2, 3):
        if len(words) >= n * 3:
            ngrams = [tuple(words[i : i + n]) for i in range(0, len(words) - n + 1, n)]
            if len(ngrams) >= 3 and len(set(ngrams)) == 1:
                return True, f"ngram_loop_{n}"

    return False, ""


# ---------------------------------------------------------------------------
# Structured Per-Session JSONL Telemetry Logger
# ---------------------------------------------------------------------------
class SessionTelemetryLogger:
    """Writes structured per-utterance telemetry into logs/session_YYYYMMDD_HHMMSS.jsonl."""

    def __init__(self) -> None:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.path = LOGS_DIR / f"session_{stamp}.jsonl"
        self._fp = self.path.open("a", encoding="utf-8")

    def log(self, event: str, **fields: Any) -> None:
        record = {
            "ts": datetime.now().isoformat(timespec="milliseconds"),
            "event": event,
            **fields,
        }
        try:
            self._fp.write(json.dumps(record, ensure_ascii=False) + "\n")
            self._fp.flush()
        except Exception:
            pass

    def close(self) -> None:
        try:
            self._fp.close()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Local Multi-Engine Inference Engine
# ---------------------------------------------------------------------------
class LocalInferenceEngine:
    """
    Manages preloaded Silero VAD, selectable German STT (Parakeet-TDT-v3,
    Whisper Turbo Q4, Whisper Turbo FP16), and dual-mode German -> English
    translation (hardened Opus-MT + optional Qwen2.5-3B-Instruct-4bit via mlx-lm).
    """

    def __init__(self) -> None:
        self.vad_use_onnx: bool = True
        self.vad_model: Any = None

        # STT state
        self.active_stt_engine: str = DEFAULT_STT_ENGINE
        self.parakeet_model: Any = None
        self.warmed_whisper_repos: set[str] = set()

        # MT state
        self.active_mt_engine: str = DEFAULT_MT_ENGINE
        self.mt_tokenizer: MarianTokenizer | None = None
        self.mt_model: MarianMTModel | None = None
        self.llm_model: Any = None
        self.llm_tokenizer: Any = None
        self.llm_sampler: Any = None

        self.ready: bool = False
        self.executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="mlx-worker"
        )

    def _clear_mlx_cache(self) -> None:
        try:
            if hasattr(mx, "clear_cache"):
                mx.clear_cache()
            elif hasattr(mx, "metal") and hasattr(mx.metal, "clear_cache"):
                mx.metal.clear_cache()
        except Exception:
            pass
        gc.collect()

    def load_all(self) -> None:
        """Preload Silero VAD, default STT engine, and default Opus-MT at startup."""
        start_total = time.perf_counter()
        torch.set_num_threads(1)

        logger.info("=" * 72)
        logger.info("Initializing Phase 3 Local DE -> EN Live Subtitle Engine")
        logger.info("=" * 72)

        # 1/3: Silero VAD (ONNX Runtime preferred)
        t0 = time.perf_counter()
        logger.info("[1/3] Loading Silero VAD (onnx=True)...")
        try:
            self.vad_model = load_silero_vad(onnx=True)
            self.vad_use_onnx = True
            logger.info("[1/3] Silero VAD ready (ONNX Runtime) in %.2fs", time.perf_counter() - t0)
        except Exception as exc:
            logger.warning("[1/3] ONNX Silero VAD unavailable (%s); falling back to PyTorch...", exc)
            self.vad_model = load_silero_vad(onnx=False)
            self.vad_use_onnx = False
            logger.info("[1/3] Silero VAD ready (PyTorch fallback) in %.2fs", time.perf_counter() - t0)

        # 2/3: Default German STT Engine
        t1 = time.perf_counter()
        self.ensure_stt_engine(self.active_stt_engine)
        logger.info(
            "[2/3] Default STT engine (%s) warm in %.2fs",
            self.active_stt_engine,
            time.perf_counter() - t1,
        )

        # 3/3: Default Opus-MT German -> English Translator
        t2 = time.perf_counter()
        logger.info("[3/3] Loading local German -> English translator (%s)...", OPUS_MT_REPO)
        self.mt_tokenizer = MarianTokenizer.from_pretrained(OPUS_MT_REPO)
        self.mt_model = MarianMTModel.from_pretrained(OPUS_MT_REPO)
        self.mt_model.eval()
        self.mt_model.to("cpu")
        _ = self._translate_opus_batch(["Hallo Welt."])
        logger.info("[3/3] Helsinki-NLP/opus-mt-de-en ready in %.2fs", time.perf_counter() - t2)

        if self.active_mt_engine == "mlx-llm":
            self.ensure_mt_engine("mlx-llm")

        self.ready = True
        logger.info("-" * 72)
        logger.info(
            "All models ready in %.2fs | STT=%s | MT=%s | Open http://localhost:8765",
            time.perf_counter() - start_total,
            self.active_stt_engine,
            self.active_mt_engine,
        )
        logger.info("-" * 72)

    def ensure_stt_engine(self, requested: str) -> str:
        """Load and warm up requested STT engine on demand, clearing stale MLX cache."""
        engine_name = requested if requested in VALID_STT_ENGINES else "whisper-q4"

        if engine_name == "parakeet" and not HAS_PARAKEET:
            logger.warning("parakeet-mlx not installed; falling back to whisper-q4.")
            engine_name = "whisper-q4"

        if engine_name == "parakeet":
            if self.parakeet_model is None:
                logger.info("Loading Parakeet-TDT-v3 (%s)...", PARAKEET_REPO)
                self.parakeet_model = parakeet_from_pretrained(PARAKEET_REPO)
                # Warmup pass on 1s silence
                self._transcribe_parakeet(np.zeros(SAMPLE_RATE, dtype=np.float32))
                logger.info("Parakeet-TDT-v3 warm and ready.")
        else:
            # Release parakeet weights if switching back to Whisper to protect 16 GB RAM
            if self.parakeet_model is not None:
                self.parakeet_model = None
                self._clear_mlx_cache()

            repo = WHISPER_Q4_REPO if engine_name == "whisper-q4" else WHISPER_FP16_REPO
            if repo not in self.warmed_whisper_repos:
                logger.info("Preloading & warming up mlx-whisper (%s)...", repo)
                mlx_whisper.transcribe(
                    np.zeros(SAMPLE_RATE, dtype=np.float32),
                    path_or_hf_repo=repo,
                    language="de",
                    task="transcribe",
                    temperature=0.0,
                    no_speech_threshold=0.55,
                    condition_on_previous_text=False,
                    verbose=False,
                )
                self.warmed_whisper_repos.add(repo)
                logger.info("mlx-whisper (%s) warm and cached.", repo)

        self.active_stt_engine = engine_name
        return engine_name

    def ensure_mt_engine(self, requested: str) -> str:
        """Switch between fast Opus-MT and optional idiomatic 4-bit MLX LLM."""
        mode = requested if requested in VALID_MT_ENGINES else "opus"

        if mode == "mlx-llm" and not HAS_MLX_LM:
            logger.warning("mlx-lm not installed; staying on opus-mt-de-en.")
            mode = "opus"

        if mode == "mlx-llm" and self.llm_model is None:
            logger.info("Loading local idiomatic translator (%s)...", MLX_LLM_REPO)
            t0 = time.perf_counter()
            self.llm_model, self.llm_tokenizer = mlx_lm_load(MLX_LLM_REPO)
            self.llm_sampler = mlx_make_sampler(temp=0.0) if mlx_make_sampler else None
            _ = self._translate_mlx_llm("Hallo Welt.", deque(), "")
            logger.info("Idiomatic 4-bit MLX LLM ready in %.2fs", time.perf_counter() - t0)
        elif mode == "opus" and self.llm_model is not None:
            # Free ~1.8 GB unified memory when switching back to Opus-MT
            self.llm_model = None
            self.llm_tokenizer = None
            self.llm_sampler = None
            self._clear_mlx_cache()

        self.active_mt_engine = mode
        return mode

    def create_session_vad(self) -> Any:
        try:
            model = load_silero_vad(onnx=self.vad_use_onnx)
            model.reset_states()
            return model
        except Exception:
            self.vad_model.reset_states()
            return self.vad_model

    def _transcribe_parakeet(self, audio_f32: np.ndarray) -> str:
        assert self.parakeet_model is not None
        # Path 1: Official in-memory streaming context (zero disk I/O)
        if hasattr(self.parakeet_model, "transcribe_stream"):
            try:
                audio_mx = mx.array(audio_f32, dtype=mx.float32)
                with self.parakeet_model.transcribe_stream() as transcriber:
                    transcriber.add_audio(audio_mx)
                    result = transcriber.result
                return str(getattr(result, "text", result)).strip()
            except Exception:
                pass

        # Path 2: Direct logmel + generate path if exposed in this parakeet-mlx version
        if parakeet_get_logmel is not None and ParakeetDecodingConfig is not None:
            try:
                audio_mx = mx.array(audio_f32, dtype=mx.float32)
                mel = parakeet_get_logmel(audio_mx, self.parakeet_model.preprocessor_config)
                alignments = self.parakeet_model.generate(
                    mel, decoding_config=ParakeetDecodingConfig()
                )
                if isinstance(alignments, list):
                    return " ".join(getattr(a, "text", str(a)) for a in alignments).strip()
                return str(getattr(alignments, "text", alignments)).strip()
            except Exception:
                pass

        # Path 3: Universal temporary WAV fallback
        pcm16 = np.clip(audio_f32 * 32767.0, -32768, 32767).astype("<i2")
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
            with wave.open(tmp.name, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(SAMPLE_RATE)
                wf.writeframes(pcm16.tobytes())
            res = self.parakeet_model.transcribe(tmp.name)
            return str(getattr(res, "text", res)).strip()

    def _transcribe_whisper(
        self, audio_f32: np.ndarray, repo: str, glossary: str
    ) -> str:
        kwargs: dict[str, Any] = {
            "path_or_hf_repo": repo,
            "language": "de",
            "task": "transcribe",
            "temperature": 0.0,
            "no_speech_threshold": 0.55,
            "condition_on_previous_text": False,
            "verbose": False,
        }
        cleaned_glossary = glossary.strip()
        if cleaned_glossary:
            kwargs["initial_prompt"] = cleaned_glossary[:220]

        result = mlx_whisper.transcribe(audio_f32, **kwargs)
        return str(result.get("text", "")).strip()

    def _translate_opus_batch(self, sentences: list[str]) -> list[str]:
        assert self.mt_tokenizer is not None and self.mt_model is not None
        if not sentences:
            return []
        encoded = self.mt_tokenizer(
            sentences,
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=256,
        )
        with torch.no_grad():
            generated = self.mt_model.generate(
                **encoded,
                max_new_tokens=160,
                num_beams=1,
                do_sample=False,
            )
        decoded = self.mt_tokenizer.batch_decode(generated, skip_special_tokens=True)
        return [MULTISPACE_RE.sub(" ", text).strip() for text in decoded]

    def _translate_opus_safe(
        self, german_text: str, rolling_history: deque[str]
    ) -> str:
        """
        Hardened Helsinki-NLP/opus-mt-de-en translation:
        1. Guards 1-2 word fragments against MarianMT hallucinated expansions
           (e.g., 'konzentrieren.' -> '- I'm not going to be able to concentrate.'
            or 'bist.' -> 'The').
        2. Requires strict word-boundary alignment before stripping rolling-context
           prefixes so partial words/punctuation never leak.
        3. Splits multi-sentence German inputs cleanly in one batch call.
        """
        cleaned = german_text.strip()
        if not cleaned:
            return ""

        words = WORD_TOKEN_RE.findall(cleaned)
        word_count = len(words)

        # Short 1-2 word fragment guard: skip rolling context & avoid period-triggered hallucination
        if word_count <= 2:
            bare = cleaned.rstrip(".!?").strip()
            candidate = self._translate_opus_batch([bare])[0] if bare else ""
            cand_words = WORD_TOKEN_RE.findall(candidate)
            # Reject bogus MarianMT expansions or bare article artifacts ("The")
            if (
                len(cand_words) >= word_count * 4 + 2
                or candidate.lower().strip(" .,-") in {"the", "a", "an", "to"}
            ):
                alt = self._translate_opus_batch([cleaned])[0]
                alt_words = WORD_TOKEN_RE.findall(alt)
                if len(alt_words) <= word_count * 3 + 1 and alt.lower().strip(" .,-") not in {
                    "the",
                    "a",
                    "an",
                }:
                    return alt
                return bare
            return candidate

        # Rolling context for unfinished German clauses (strict boundary alignment)
        prev_de = rolling_history[-1] if rolling_history else ""
        looks_like_continuation = bool(
            prev_de
            and not prev_de.endswith((".", "!", "?"))
            and 3 <= len(WORD_TOKEN_RE.findall(prev_de)) <= 16
        )

        if looks_like_continuation:
            prev_clean = prev_de.rstrip(",;: ").strip()
            combined_de = f"{prev_clean} {cleaned}"
            if combined_de[-1] not in ".!?":
                combined_de = f"{combined_de}."

            prev_en, combined_en = self._translate_opus_batch([prev_clean, combined_de])
            prev_en_norm = prev_en.rstrip(".!?,;: ").strip()

            # Require exact prefix match followed strictly by space or punctuation boundary
            if (
                prev_en_norm
                and len(prev_en_norm) >= 6
                and combined_en.lower().startswith(prev_en_norm.lower())
                and len(combined_en) > len(prev_en_norm) + 4
            ):
                next_char = combined_en[len(prev_en_norm)]
                if next_char in " ,;:-—":
                    tail = combined_en[len(prev_en_norm) :].lstrip(" ,;:-—.")
                    if tail and len(WORD_TOKEN_RE.findall(tail)) >= 2:
                        return tail[0].upper() + tail[1:]

        # Batched sentence translation
        parts = [p.strip() for p in SENTENCE_SPLIT_RE.split(cleaned) if p.strip()]
        normalized_parts = [p if p[-1] in ".!?" else f"{p}." for p in parts]
        translated_parts = self._translate_opus_batch(normalized_parts)
        return " ".join(p for p in translated_parts if p).strip()

    def _translate_mlx_llm(
        self, german_text: str, rolling_history: deque[str], glossary: str
    ) -> str:
        """Idiomatic German -> English subtitle translation using Qwen2.5-3B-Instruct-4bit."""
        assert self.llm_model is not None and self.llm_tokenizer is not None

        context_lines = list(rolling_history)[-2:]
        sys_parts = [
            "Translate the final German subtitle line into natural, idiomatic English.",
            "Output ONLY the English translation with no quotes, notes, or explanations.",
        ]
        if glossary.strip():
            sys_parts.append(f"Keep these terms/names accurate: {glossary.strip()[:160]}.")

        user_prompt = ""
        if context_lines:
            ctx = "\n".join(f"- {line}" for line in context_lines)
            user_prompt += f"Previous German context (do not translate):\n{ctx}\n\n"
        user_prompt += f"Translate to English:\n{german_text}"

        messages = [
            {"role": "system", "content": " ".join(sys_parts)},
            {"role": "user", "content": user_prompt},
        ]
        prompt = self.llm_tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True
        )
        gen_kwargs: dict[str, Any] = {
            "prompt": prompt,
            "max_tokens": 140,
            "verbose": False,
        }
        if self.llm_sampler is not None:
            gen_kwargs["sampler"] = self.llm_sampler
        raw = mlx_lm_generate(
            self.llm_model,
            self.llm_tokenizer,
            **gen_kwargs,
        )
        cleaned = MULTISPACE_RE.sub(" ", raw).strip().strip('"').strip("'")
        return cleaned

    def transcribe_and_translate(
        self,
        audio_f32: np.ndarray,
        rolling_history: deque[str],
        stt_engine: str,
        mt_engine: str,
        glossary: str,
        is_draft: bool = False,
        translate_en: bool = True,
    ) -> dict[str, Any]:
        """Run selected STT -> hallucination filter -> optional MT with timing breakdown."""
        actual_stt = self.ensure_stt_engine(stt_engine)
        actual_mt = self.ensure_mt_engine(mt_engine) if translate_en else "off"

        t_stt_start = time.perf_counter()
        if actual_stt == "parakeet":
            raw_de = self._transcribe_parakeet(audio_f32)
        elif actual_stt == "whisper-q4":
            raw_de = self._transcribe_whisper(audio_f32, WHISPER_Q4_REPO, glossary)
        else:
            raw_de = self._transcribe_whisper(audio_f32, WHISPER_FP16_REPO, glossary)
        stt_ms = int((time.perf_counter() - t_stt_start) * 1000)

        cleaned_de = clean_german_text(raw_de)
        hallucinated, reason = is_hallucination(cleaned_de)
        if hallucinated:
            return {
                "filtered": True,
                "reason": reason,
                "raw_de": raw_de,
                "stt_ms": stt_ms,
                "mt_ms": 0,
                "stt_engine": actual_stt,
                "mt_engine": actual_mt,
            }

        # When English translation is turned off, skip MT completely to save CPU/GPU
        # while still appending German dialogue to rolling_history for instant context later.
        if not translate_en:
            if not is_draft:
                rolling_history.append(cleaned_de)
            return {
                "filtered": False,
                "de": cleaned_de,
                "en": "",
                "stt_ms": stt_ms,
                "mt_ms": 0,
                "stt_engine": actual_stt,
                "mt_engine": "off",
            }

        # 80/20 speed trick: always use instant 30 ms Opus-MT for live drafts,
        # and use idiomatic 4-bit MLX LLM (when selected) on finalized utterances!
        use_llm = (actual_mt == "mlx-llm") and (not is_draft) and (self.llm_model is not None)
        t_mt_start = time.perf_counter()
        if use_llm:
            english = self._translate_mlx_llm(cleaned_de, rolling_history, glossary)
            if not english:
                english = self._translate_opus_safe(cleaned_de, rolling_history)
        else:
            english = self._translate_opus_safe(cleaned_de, rolling_history)
        mt_ms = int((time.perf_counter() - t_mt_start) * 1000)

        if not english:
            return {
                "filtered": True,
                "reason": "empty_translation",
                "raw_de": raw_de,
                "stt_ms": stt_ms,
                "mt_ms": mt_ms,
                "stt_engine": actual_stt,
                "mt_engine": actual_mt,
            }

        if not is_draft:
            rolling_history.append(cleaned_de)

        return {
            "filtered": False,
            "de": cleaned_de,
            "en": english,
            "stt_ms": stt_ms,
            "mt_ms": mt_ms,
            "stt_engine": actual_stt,
            "mt_engine": "mlx-llm" if use_llm else "opus",
        }

    def shutdown(self) -> None:
        self.executor.shutdown(wait=False, cancel_futures=True)


engine = LocalInferenceEngine()


# ---------------------------------------------------------------------------
# Energy-Valley Speech Segmenter (Per WebSocket Session)
# ---------------------------------------------------------------------------
@dataclass
class SpeechSegmenter:
    """
    Processes 16 kHz float32 PCM in 512-sample (32 ms) frames via Silero VAD.

    - 224 ms pre-roll ring buffer preserves opening consonants.
    - 192 ms micro-pause early split after >= 2.82 s of speech (avoids German stop-consonant cuts).
    - 288 ms trailing silence flush closes natural utterances cleanly.
    - 6.0 s hard cap scans backward 384 ms to slice at the lowest-RMS energy valley
      with ZERO duplicate overlap tail (eliminating doubled words).
    - Emits throttled ~1.44 s live draft snapshots while speaking.
    """

    vad_model: Any
    threshold: float = VAD_THRESHOLD
    sample_residual: np.ndarray = field(
        default_factory=lambda: np.empty(0, dtype=np.float32)
    )
    pre_speech_buffer: deque[np.ndarray] = field(
        default_factory=lambda: deque(maxlen=PRE_SPEECH_FRAMES)
    )
    speech_frames: list[np.ndarray] = field(default_factory=list)
    frame_rms: list[float] = field(default_factory=list)
    in_speech: bool = False
    silent_frame_count: int = 0
    frames_since_draft: int = 0
    total_frames_seen: int = 0

    def _vad_probability(self, frame_512: np.ndarray) -> float:
        tensor = torch.from_numpy(frame_512).unsqueeze(0)
        with torch.no_grad():
            prob = self.vad_model(tensor, SAMPLE_RATE)
        return float(prob.item())

    def feed_pcm_int16(
        self, pcm_bytes: bytes
    ) -> tuple[list[tuple[np.ndarray, int]], tuple[np.ndarray, int] | None]:
        """
        Accept raw little-endian Int16 PCM bytes.
        Returns (completed_final_segments, optional_live_draft_snapshot)
        where each item is (audio_f32, stream_ms).
        """
        usable_len = len(pcm_bytes) - (len(pcm_bytes) % 2)
        if usable_len <= 0:
            return [], None

        pcm_int16 = np.frombuffer(pcm_bytes[:usable_len], dtype="<i2")
        audio_f32 = np.clip(pcm_int16.astype(np.float32) / 32768.0, -1.0, 1.0)

        buffer = (
            np.concatenate((self.sample_residual, audio_f32))
            if self.sample_residual.size > 0
            else audio_f32
        )

        completed_finals: list[tuple[np.ndarray, int]] = []
        draft_snapshot: tuple[np.ndarray, int] | None = None
        offset = 0
        total = buffer.size

        while offset + VAD_FRAME_SAMPLES <= total:
            frame = buffer[offset : offset + VAD_FRAME_SAMPLES].copy()
            offset += VAD_FRAME_SAMPLES
            self.total_frames_seen += 1
            stream_ms = int(self.total_frames_seen * FRAME_DURATION_MS)
            rms = float(np.sqrt(np.mean(frame * frame)))

            prob = self._vad_probability(frame)
            is_speech = prob >= self.threshold

            if not self.in_speech:
                self.pre_speech_buffer.append(frame)
                if is_speech:
                    self.in_speech = True
                    self.silent_frame_count = 0
                    self.frames_since_draft = 0
                    self.speech_frames = list(self.pre_speech_buffer)
                    self.frame_rms = [
                        float(np.sqrt(np.mean(f * f))) for f in self.speech_frames
                    ]
                    self.pre_speech_buffer.clear()
            else:
                self.speech_frames.append(frame)
                self.frame_rms.append(rms)

                if is_speech:
                    self.silent_frame_count = 0
                    self.frames_since_draft += 1
                else:
                    self.silent_frame_count += 1

                # Case 1: Full trailing silence flush (288 ms)
                if self.silent_frame_count >= SILENCE_FLUSH_FRAMES:
                    seg = self._finalize_frames(
                        self.speech_frames, trim_silence=self.silent_frame_count
                    )
                    if seg is not None:
                        completed_finals.append((seg, stream_ms))
                    self._reset_active_utterance()

                # Case 2: Safe micro-pause early split (>= 2.82 s speech + 192 ms pause)
                elif (
                    len(self.speech_frames) >= EARLY_SPLIT_MIN_FRAMES
                    and self.silent_frame_count >= EARLY_SPLIT_SILENCE_FRAMES
                ):
                    seg = self._finalize_frames(
                        self.speech_frames, trim_silence=self.silent_frame_count
                    )
                    if seg is not None:
                        completed_finals.append((seg, stream_ms))
                    self._reset_active_utterance()

                # Case 3: 6.0 s hard cap -> backtrack up to 384 ms for lowest-RMS energy valley
                elif len(self.speech_frames) >= MAX_SPEECH_FRAMES:
                    n_frames = len(self.speech_frames)
                    search_start = max(
                        PRE_SPEECH_FRAMES + 10, n_frames - ENERGY_VALLEY_BACKTRACK_FRAMES
                    )
                    valley_rel = int(np.argmin(self.frame_rms[search_start:n_frames]))
                    cut_idx = search_start + valley_rel

                    # Cut cleanly AT the valley with ZERO duplicate overlap tail
                    head_frames = self.speech_frames[:cut_idx]
                    remainder_frames = self.speech_frames[cut_idx:]
                    remainder_rms = self.frame_rms[cut_idx:]

                    seg = self._finalize_frames(head_frames, trim_silence=0)
                    if seg is not None:
                        completed_finals.append((seg, stream_ms))

                    self.speech_frames = remainder_frames
                    self.frame_rms = remainder_rms
                    self.silent_frame_count = 0
                    self.frames_since_draft = 0

                # Case 4: Throttled live draft snapshot (~1.44 s while actively speaking)
                elif (
                    is_speech
                    and len(self.speech_frames) >= DRAFT_MIN_FRAMES
                    and self.frames_since_draft >= DRAFT_INTERVAL_FRAMES
                ):
                    self.frames_since_draft = 0
                    draft_snapshot = (np.concatenate(self.speech_frames), stream_ms)

        self.sample_residual = buffer[offset:].copy()
        return completed_finals, draft_snapshot

    def _finalize_frames(
        self, frames: list[np.ndarray], trim_silence: int
    ) -> np.ndarray | None:
        if trim_silence > 3:
            trim_count = trim_silence - 3
            frames = frames[:-trim_count] if trim_count < len(frames) else frames
        if not frames:
            return None
        segment = np.concatenate(frames)
        if segment.size < MIN_SPEECH_SAMPLES:
            return None
        return segment

    def _reset_active_utterance(self) -> None:
        self.in_speech = False
        self.silent_frame_count = 0
        self.frames_since_draft = 0
        self.speech_frames = []
        self.frame_rms = []


@dataclass(order=True)
class InferenceJob:
    priority: int
    seq: int
    audio: np.ndarray | None = field(compare=False)
    is_draft: bool = field(compare=False)
    enqueued_at: float = field(compare=False)
    stream_ms: int = field(compare=False)


# ---------------------------------------------------------------------------
# FastAPI Application & Lifespan
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(_app: FastAPI):
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(engine.executor, engine.load_all)
    yield
    logger.info("Shutting down local subtitle server...")
    engine.shutdown()


app = FastAPI(
    title="Local DE -> EN Live Subtitle Server (Phase 3)",
    description="100% local Apple Silicon multi-engine German speech-to-text and English subtitle server.",
    lifespan=lifespan,
)


@app.get("/")
async def serve_index() -> FileResponse:
    """Serve the standalone dark-mode test UI and Document PiP frontend."""
    return FileResponse(STATIC_INDEX_PATH, media_type="text/html; charset=utf-8")


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """
    Backward-compatible WebSocket endpoint:
    - Receives binary 16 kHz mono Int16 PCM frames AND optional JSON config messages.
    - Streams back JSON status, subtitle_draft, and subtitle messages with timing breakdown.
    """
    await websocket.accept()
    telemetry = SessionTelemetryLogger()
    logger.info("WebSocket client connected. Telemetry log: %s", telemetry.path.name)

    if not engine.ready:
        await websocket.send_json(
            {
                "type": "status",
                "state": "loading",
                "detail": "Preloading Silero VAD, STT, and translator...",
                "stt_engine": engine.active_stt_engine,
                "mt_engine": engine.active_mt_engine,
            }
        )
        while not engine.ready:
            await asyncio.sleep(0.2)

    session_cfg: dict[str, Any] = {
        "stt_engine": engine.active_stt_engine,
        "mt_engine": engine.active_mt_engine,
        "glossary": "",
        "translate_en": True,  # Default True for legacy clients; extension sends explicit bool
    }
    telemetry.log("session_start", **session_cfg)

    def listening_detail() -> str:
        mt_label = session_cfg["mt_engine"] if session_cfg["translate_en"] else "EN off"
        return f"Listening ({session_cfg['stt_engine']} · {mt_label})"

    session_vad = engine.create_session_vad()
    segmenter = SpeechSegmenter(vad_model=session_vad, threshold=VAD_THRESHOLD)
    rolling_history: deque[str] = deque(maxlen=3)
    job_queue: asyncio.PriorityQueue[InferenceJob] = asyncio.PriorityQueue(maxsize=12)

    subtitle_counter = 0
    seq_counter = 0
    pending_finals = 0
    worker_busy = False

    async def safe_send(payload: dict[str, Any]) -> None:
        try:
            await websocket.send_json(payload)
        except Exception:
            pass

    def drop_queued_drafts() -> int:
        """Remove any queued stale draft items so finalized utterances run immediately."""
        kept: list[InferenceJob] = []
        dropped = 0
        while not job_queue.empty():
            try:
                item = job_queue.get_nowait()
                job_queue.task_done()
                if item.is_draft:
                    dropped += 1
                else:
                    kept.append(item)
            except asyncio.QueueEmpty:
                break
        for item in kept:
            job_queue.put_nowait(item)
        return dropped

    async def inference_worker() -> None:
        nonlocal subtitle_counter, pending_finals, worker_busy
        loop = asyncio.get_running_loop()

        while True:
            job = await job_queue.get()
            if job.audio is None:
                job_queue.task_done()
                break

            # Preempt stale draft if a finalized segment is waiting
            if job.is_draft and pending_finals > 0:
                telemetry.log(
                    "draft_skipped",
                    reason="preempted_by_final",
                    stream_ms=job.stream_ms,
                )
                job_queue.task_done()
                continue

            worker_busy = True
            queue_ms = int((time.perf_counter() - job.enqueued_at) * 1000)
            audio_duration_ms = int((job.audio.size / SAMPLE_RATE) * 1000)

            await safe_send(
                {
                    "type": "status",
                    "state": "transcribing",
                    "detail": (
                        f"Live draft ({audio_duration_ms / 1000:.1f}s · {session_cfg['stt_engine']})"
                        if job.is_draft
                        else f"Finalizing {audio_duration_ms / 1000:.1f}s ({session_cfg['stt_engine']})"
                    ),
                    "stt_engine": session_cfg["stt_engine"],
                    "mt_engine": session_cfg["mt_engine"],
                }
            )

            try:
                out = await loop.run_in_executor(
                    engine.executor,
                    engine.transcribe_and_translate,
                    job.audio,
                    rolling_history,
                    session_cfg["stt_engine"],
                    session_cfg["mt_engine"],
                    session_cfg["glossary"],
                    job.is_draft,
                    bool(session_cfg["translate_en"]),
                )

                if out.get("filtered"):
                    telemetry.log(
                        "hallucination_filtered",
                        is_draft=job.is_draft,
                        reason=out.get("reason"),
                        raw_de=out.get("raw_de", ""),
                        stream_ms=job.stream_ms,
                        audio_duration_ms=audio_duration_ms,
                        queue_ms=queue_ms,
                        stt_ms=out.get("stt_ms", 0),
                    )
                else:
                    stt_ms = int(out["stt_ms"])
                    mt_ms = int(out["mt_ms"])
                    latency_ms = stt_ms + mt_ms
                    de_text = str(out["de"])
                    en_text = str(out["en"])

                    if job.is_draft:
                        # Only emit draft if no final superseded it mid-flight
                        if pending_finals == 0:
                            telemetry.log(
                                "subtitle_draft",
                                stream_ms=job.stream_ms,
                                audio_duration_ms=audio_duration_ms,
                                queue_ms=queue_ms,
                                stt_ms=stt_ms,
                                mt_ms=mt_ms,
                                latency_ms=latency_ms,
                                stt_engine=out["stt_engine"],
                                mt_engine=out["mt_engine"],
                                translate_en=bool(session_cfg["translate_en"]),
                                de=de_text,
                                en=en_text,
                            )
                            await safe_send(
                                {
                                    "type": "subtitle_draft",
                                    "de": de_text,
                                    "en": en_text,
                                    "latency_ms": latency_ms,
                                    "stt_ms": stt_ms,
                                    "mt_ms": mt_ms,
                                    "queue_ms": queue_ms,
                                    "mt_engine": out["mt_engine"],
                                }
                            )
                    else:
                        subtitle_counter += 1
                        logger.info(
                            "[#%d | %d ms (STT %d + MT %d | Q %d) | %s/%s] DE: %s%s",
                            subtitle_counter,
                            latency_ms,
                            stt_ms,
                            mt_ms,
                            queue_ms,
                            out["stt_engine"],
                            out["mt_engine"],
                            de_text,
                            f" -> EN: {en_text}" if en_text else " (EN off)",
                        )
                        telemetry.log(
                            "subtitle",
                            id=subtitle_counter,
                            stream_ms=job.stream_ms,
                            audio_duration_ms=audio_duration_ms,
                            queue_ms=queue_ms,
                            stt_ms=stt_ms,
                            mt_ms=mt_ms,
                            latency_ms=latency_ms,
                            stt_engine=out["stt_engine"],
                            mt_engine=out["mt_engine"],
                            translate_en=bool(session_cfg["translate_en"]),
                            de=de_text,
                            en=en_text,
                        )
                        await safe_send(
                            {
                                "type": "subtitle",
                                "id": subtitle_counter,
                                "de": de_text,
                                "en": en_text,
                                "latency_ms": latency_ms,
                                "stt_ms": stt_ms,
                                "mt_ms": mt_ms,
                                "queue_ms": queue_ms,
                                "stt_engine": out["stt_engine"],
                                "mt_engine": out["mt_engine"],
                            }
                        )
            except Exception as exc:
                logger.exception("Error during inference: %s", exc)
            finally:
                if not job.is_draft:
                    pending_finals = max(0, pending_finals - 1)
                worker_busy = False
                job_queue.task_done()
                if job_queue.empty():
                    await safe_send(
                        {
                            "type": "status",
                            "state": "listening",
                            "detail": listening_detail(),
                            "stt_engine": session_cfg["stt_engine"],
                            "mt_engine": session_cfg["mt_engine"],
                            "translate_en": bool(session_cfg["translate_en"]),
                        }
                    )

    worker_task = asyncio.create_task(inference_worker())

    await safe_send(
        {
            "type": "status",
            "state": "listening",
            "detail": listening_detail(),
            "stt_engine": session_cfg["stt_engine"],
            "mt_engine": session_cfg["mt_engine"],
            "translate_en": bool(session_cfg["translate_en"]),
        }
    )

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break

            # Optional JSON control messages (engine switches, translate_en & glossary hints)
            text_payload = message.get("text")
            if text_payload:
                try:
                    cfg = json.loads(text_payload)
                    if cfg.get("type") == "config":
                        req_stt = cfg.get("stt_engine", session_cfg["stt_engine"])
                        req_mt = cfg.get("mt_engine", session_cfg["mt_engine"])
                        req_glossary = str(cfg.get("glossary", session_cfg["glossary"]))[:240]
                        req_translate_en = (
                            bool(cfg["translate_en"])
                            if "translate_en" in cfg
                            else bool(session_cfg["translate_en"])
                        )

                        prev_stt = session_cfg["stt_engine"]
                        prev_mt = session_cfg["mt_engine"]
                        prev_translate = bool(session_cfg["translate_en"])

                        if req_stt in VALID_STT_ENGINES:
                            session_cfg["stt_engine"] = req_stt
                        if req_mt in VALID_MT_ENGINES:
                            session_cfg["mt_engine"] = req_mt
                        session_cfg["glossary"] = req_glossary
                        session_cfg["translate_en"] = req_translate_en

                        stt_changed = session_cfg["stt_engine"] != prev_stt
                        mt_needs_load = session_cfg["translate_en"] and (
                            session_cfg["mt_engine"] != prev_mt
                            or (not prev_translate and session_cfg["mt_engine"] == "mlx-llm")
                        )
                        mt_should_unload_llm = (
                            session_cfg["mt_engine"] == "opus" and engine.llm_model is not None
                        )

                        telemetry.log("config_change", **session_cfg)
                        logger.info(
                            "Session config updated: STT=%s | MT=%s | translate_en=%s | glossary=%r",
                            session_cfg["stt_engine"],
                            session_cfg["mt_engine"],
                            session_cfg["translate_en"],
                            session_cfg["glossary"],
                        )

                        if stt_changed or mt_needs_load or mt_should_unload_llm:
                            await safe_send(
                                {
                                    "type": "status",
                                    "state": "loading",
                                    "detail": (
                                        f"Loading {session_cfg['stt_engine']}..."
                                        if stt_changed
                                        else f"Loading {session_cfg['mt_engine']}..."
                                    ),
                                    "stt_engine": session_cfg["stt_engine"],
                                    "mt_engine": session_cfg["mt_engine"],
                                    "translate_en": bool(session_cfg["translate_en"]),
                                }
                            )
                            loop = asyncio.get_running_loop()
                            if stt_changed:
                                actual_stt = await loop.run_in_executor(
                                    engine.executor,
                                    engine.ensure_stt_engine,
                                    session_cfg["stt_engine"],
                                )
                                session_cfg["stt_engine"] = actual_stt
                            if mt_needs_load or mt_should_unload_llm:
                                actual_mt = await loop.run_in_executor(
                                    engine.executor,
                                    engine.ensure_mt_engine,
                                    session_cfg["mt_engine"],
                                )
                                session_cfg["mt_engine"] = actual_mt

                        await safe_send(
                            {
                                "type": "status",
                                "state": "listening",
                                "detail": listening_detail(),
                                "stt_engine": session_cfg["stt_engine"],
                                "mt_engine": session_cfg["mt_engine"],
                                "translate_en": bool(session_cfg["translate_en"]),
                            }
                        )
                except Exception as exc:
                    logger.warning("Ignored malformed WS config JSON: %s", exc)
                continue

            raw_bytes = message.get("bytes")
            if not raw_bytes:
                continue

            finals, draft = segmenter.feed_pcm_int16(raw_bytes)

            for seg_audio, stream_ms in finals:
                dropped = drop_queued_drafts()
                if dropped:
                    telemetry.log("draft_skipped", reason="dropped_for_final", count=dropped)
                if job_queue.full():
                    try:
                        evicted = job_queue.get_nowait()
                        if not evicted.is_draft:
                            pending_finals = max(0, pending_finals - 1)
                        job_queue.task_done()
                    except asyncio.QueueEmpty:
                        pass
                seq_counter += 1
                pending_finals += 1
                await job_queue.put(
                    InferenceJob(
                        priority=PRIORITY_FINAL,
                        seq=seq_counter,
                        audio=seg_audio,
                        is_draft=False,
                        enqueued_at=time.perf_counter(),
                        stream_ms=stream_ms,
                    )
                )

            # Enqueue throttled live draft ONLY when worker & queue are completely idle
            if draft is not None:
                if worker_busy or pending_finals > 0 or not job_queue.empty():
                    telemetry.log(
                        "draft_skipped",
                        reason="worker_busy",
                        stream_ms=draft[1],
                    )
                else:
                    seq_counter += 1
                    await job_queue.put(
                        InferenceJob(
                            priority=PRIORITY_DRAFT,
                            seq=seq_counter,
                            audio=draft[0],
                            is_draft=True,
                            enqueued_at=time.perf_counter(),
                            stream_ms=draft[1],
                        )
                    )

    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected.")
    except Exception as exc:
        logger.warning("WebSocket session ended unexpectedly: %s", exc)
    finally:
        try:
            seq_counter += 1
            await job_queue.put(
                InferenceJob(
                    priority=PRIORITY_FINAL,
                    seq=seq_counter,
                    audio=None,
                    is_draft=False,
                    enqueued_at=time.perf_counter(),
                    stream_ms=0,
                )
            )
            await asyncio.wait_for(worker_task, timeout=2.0)
        except Exception:
            worker_task.cancel()
        telemetry.log("session_end", total_subtitles=subtitle_counter)
        telemetry.close()
        logger.info("WebSocket session cleaned up (%d subtitles logged).", subtitle_counter)


if __name__ == "__main__":
    uvicorn.run(
        "server:app",
        host="127.0.0.1",
        port=8765,
        reload=False,
        log_level="info",
    )
