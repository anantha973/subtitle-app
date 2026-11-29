"""
Phase 1: 100% Local German-to-English Live Subtitle Server
Target hardware: Apple Silicon Mac (M1–M5, 16 GB RAM), Python 3.13.

Pipeline:
  Browser Tab Audio (48 kHz) -> AudioWorklet (16 kHz mono Int16 PCM)
    -> WS /ws -> Silero VAD (512-sample / 32 ms frames, threshold 0.50)
    -> Speech Segmenter (224 ms pre-roll, 448 ms silence flush, 9s max, 300 ms min)
    -> asyncio.Queue -> ThreadPoolExecutor(max_workers=1)
    -> mlx-whisper (mlx-community/whisper-large-v3-turbo, de)
    -> Hallucination Filter + Punctuation Cleanup + Rolling Context
    -> Helsinki-NLP/opus-mt-de-en (MarianMT local translation)
    -> WS JSON subtitle + status events -> Main UI & Document PiP Overlay
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import mlx_whisper
import numpy as np
import torch
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from silero_vad import load_silero_vad
from transformers import MarianMTModel, MarianTokenizer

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
# Audio & VAD Constants (16 kHz mono Int16 PCM)
# ---------------------------------------------------------------------------
SAMPLE_RATE = 16_000
VAD_FRAME_SAMPLES = 512  # Exactly 32 ms at 16 kHz (required by Silero VAD v5)
FRAME_DURATION_MS = (VAD_FRAME_SAMPLES / SAMPLE_RATE) * 1000.0  # 32.0 ms

VAD_THRESHOLD = 0.50            # Balanced for anime/video with background music
PRE_SPEECH_FRAMES = 7           # 7 * 32 ms = 224 ms pre-roll ring buffer
SILENCE_FLUSH_FRAMES = 14       # 14 * 32 ms = 448 ms silence hang-time
MIN_SPEECH_MS = 300.0           # Ignore short clicks/pops under 300 ms
MIN_SPEECH_SAMPLES = int((MIN_SPEECH_MS / 1000.0) * SAMPLE_RATE)
MAX_SPEECH_SECONDS = 9.0        # Force-flush long monologues for low latency
MAX_SPEECH_FRAMES = int((MAX_SPEECH_SECONDS * 1000.0) / FRAME_DURATION_MS)  # 281 frames

WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"
TRANSLATION_REPO = "Helsinki-NLP/opus-mt-de-en"

BASE_DIR = Path(__file__).resolve().parent
STATIC_INDEX_PATH = BASE_DIR / "static" / "index.html"

# ---------------------------------------------------------------------------
# German Whisper Hallucination & Noise Filters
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


def clean_german_text(raw_text: str) -> str:
    """Normalize Whisper German text and strip bracketed sound/music markers."""
    text = MUSIC_SYMBOL_RE.sub("", raw_text)
    text = BRACKETED_NOISE_RE.sub("", text)
    text = MULTISPACE_RE.sub(" ", text).strip()
    text = SPACE_BEFORE_PUNCT_RE.sub(r"\1", text)
    # Remove stray leading punctuation or ellipsis clutter
    text = re.sub(r"^[,.;:\-–—\s]+", "", text).strip()
    return text


def is_hallucination(text: str) -> bool:
    """Reject empty outputs, punctuation-only strings, Whisper boilerplate, and word loops."""
    if not text:
        return True

    # Must contain at least 2 real alphanumeric characters
    if len(ALNUM_RE.findall(text)) < 2:
        return True

    normalized = text.lower().strip()
    stripped_punct = re.sub(r"[^\wäöüß\s']", "", normalized).strip()

    if not stripped_punct:
        return True

    if stripped_punct in HALLUCINATION_EXACT:
        return True

    for phrase in HALLUCINATION_SUBSTRINGS:
        if phrase in normalized:
            return True

    words = WORD_TOKEN_RE.findall(normalized)
    if not words:
        return True

    # Reject 3+ identical consecutive words (e.g., "nein nein nein nein")
    consecutive = 1
    for i in range(1, len(words)):
        if words[i] == words[i - 1]:
            consecutive += 1
            if consecutive >= 3:
                return True
        else:
            consecutive = 1

    # Reject utterances dominated by a single repeated word
    if len(words) >= 4:
        most_common_count = max(words.count(w) for w in set(words))
        if most_common_count / len(words) >= 0.70:
            return True

    # Reject repeated 2-word or 3-word phrase loops (e.g., "ich weiß ich weiß ich weiß")
    for n in (2, 3):
        if len(words) >= n * 3:
            ngrams = [tuple(words[i : i + n]) for i in range(0, len(words) - n + 1, n)]
            if len(ngrams) >= 3 and len(set(ngrams)) == 1:
                return True

    return False


# ---------------------------------------------------------------------------
# Local Inference Engine (Preloaded at FastAPI Lifespan Startup)
# ---------------------------------------------------------------------------
class LocalInferenceEngine:
    """Holds preloaded Silero VAD, mlx-whisper, and Helsinki-NLP MarianMT models."""

    def __init__(self) -> None:
        self.vad_use_onnx: bool = True
        self.vad_model: Any = None
        self.mt_tokenizer: MarianTokenizer | None = None
        self.mt_model: MarianMTModel | None = None
        self.mt_device: str = "cpu"
        self.ready: bool = False
        self.executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="mlx-worker"
        )

    def load_all(self) -> None:
        """Synchronously preload and warm up all local models with terminal progress."""
        start_total = time.perf_counter()
        torch.set_num_threads(1)

        logger.info("=" * 68)
        logger.info("Initializing 100%% Local DE -> EN Live Subtitle Engine")
        logger.info("=" * 68)

        # 1/3: Silero VAD (prefer ONNX for lowest CPU overhead on Python 3.13)
        t0 = time.perf_counter()
        logger.info("[1/3] Loading Silero VAD (attempting onnx=True)...")
        try:
            self.vad_model = load_silero_vad(onnx=True)
            self.vad_use_onnx = True
            logger.info(
                "[1/3] Silero VAD ready (ONNX Runtime) in %.2fs",
                time.perf_counter() - t0,
            )
        except Exception as exc:
            logger.warning(
                "[1/3] ONNX Silero VAD unavailable (%s); falling back to PyTorch...",
                exc,
            )
            self.vad_model = load_silero_vad(onnx=False)
            self.vad_use_onnx = False
            logger.info(
                "[1/3] Silero VAD ready (PyTorch fallback) in %.2fs",
                time.perf_counter() - t0,
            )

        # 2/3: mlx-whisper (download + compile Metal graph via 1s silent warmup)
        t1 = time.perf_counter()
        logger.info(
            "[2/3] Preloading & warming up mlx-whisper (%s)...", WHISPER_REPO
        )
        warmup_audio = np.zeros(SAMPLE_RATE, dtype=np.float32)
        mlx_whisper.transcribe(
            warmup_audio,
            path_or_hf_repo=WHISPER_REPO,
            language="de",
            task="transcribe",
            condition_on_previous_text=False,
            verbose=False,
        )
        logger.info(
            "[2/3] mlx-whisper warm and cached in %.2fs",
            time.perf_counter() - t1,
        )

        # 3/3: Helsinki-NLP/opus-mt-de-en (MarianMT via transformers)
        t2 = time.perf_counter()
        logger.info(
            "[3/3] Loading local German -> English translator (%s)...",
            TRANSLATION_REPO,
        )
        self.mt_tokenizer = MarianTokenizer.from_pretrained(TRANSLATION_REPO)
        self.mt_model = MarianMTModel.from_pretrained(TRANSLATION_REPO)
        self.mt_model.eval()
        # Keep MarianMT on CPU (single-sentence latency is ~25-55 ms on Apple Silicon)
        # so MLX retains clean, uncontested unified Metal GPU access.
        self.mt_device = "cpu"
        self.mt_model.to(self.mt_device)
        # Quick translation warmup
        _ = self._translate_single("Hallo Welt.")
        logger.info(
            "[3/3] Helsinki-NLP/opus-mt-de-en ready in %.2fs",
            time.perf_counter() - t2,
        )

        self.ready = True
        logger.info("-" * 68)
        logger.info(
            "All models preloaded in %.2fs. Open http://localhost:8765 in Chrome.",
            time.perf_counter() - start_total,
        )
        logger.info("-" * 68)

    def create_session_vad(self) -> Any:
        """Create an isolated stateful VAD wrapper per WebSocket session."""
        try:
            model = load_silero_vad(onnx=self.vad_use_onnx)
            model.reset_states()
            return model
        except Exception:
            # Fallback to shared model with reset states
            self.vad_model.reset_states()
            return self.vad_model

    def _translate_single(self, text: str) -> str:
        assert self.mt_tokenizer is not None and self.mt_model is not None
        encoded = self.mt_tokenizer(
            text,
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=256,
        )
        with torch.no_grad():
            generated = self.mt_model.generate(
                **encoded,
                max_new_tokens=192,
                num_beams=2,
                early_stopping=True,
            )
        decoded = self.mt_tokenizer.decode(
            generated[0], skip_special_tokens=True
        ).strip()
        return MULTISPACE_RE.sub(" ", decoded)

    def translate_with_context(
        self, german_text: str, rolling_history: deque[str]
    ) -> str:
        """
        Translate cleaned German text to English with rolling context awareness.

        When the preceding utterance ended without terminal punctuation (e.g., a
        mid-sentence pause or 9-second force-flush), translate both together to
        preserve German verb-final clause grammar and pronoun agreement, then
        isolate the newly spoken English clause cleanly.
        """
        cleaned = german_text.strip()
        if not cleaned:
            return ""

        # Check if previous segment appears to be an unfinished clause
        prev_de = rolling_history[-1] if rolling_history else ""
        looks_like_continuation = bool(
            prev_de
            and not prev_de.endswith((".", "!", "?"))
            and len(prev_de.split()) <= 18
        )

        if looks_like_continuation:
            # Translate previous segment alone and combined with the new segment
            prev_en = self._translate_single(prev_de).rstrip(". ")
            combined_de = f"{prev_de.rstrip(',;: ')} {cleaned}"
            if combined_de[-1] not in ".!?":
                combined_de = f"{combined_de}."
            combined_en = self._translate_single(combined_de)

            # Extract the new tail cleanly if the translated prefix aligns
            if (
                prev_en
                and combined_en.lower().startswith(prev_en.lower())
                and len(combined_en) > len(prev_en) + 3
            ):
                tail = combined_en[len(prev_en) :].lstrip(" ,;:-—")
                if tail:
                    return tail[0].upper() + tail[1:]

        # Standard sentence translation (ensure clean punctuation for MarianMT)
        mt_input = cleaned if cleaned[-1] in ".!?" else f"{cleaned}."
        translated = self._translate_single(mt_input)
        return translated

    def transcribe_and_translate(
        self, audio_f32: np.ndarray, rolling_history: deque[str]
    ) -> tuple[str, str, int] | None:
        """Run mlx-whisper (DE) + hallucination filter + MarianMT (DE -> EN)."""
        t_start = time.perf_counter()

        result = mlx_whisper.transcribe(
            audio_f32,
            path_or_hf_repo=WHISPER_REPO,
            language="de",
            task="transcribe",
            condition_on_previous_text=False,
            verbose=False,
        )

        raw_de = str(result.get("text", "")).strip()
        cleaned_de = clean_german_text(raw_de)

        if is_hallucination(cleaned_de):
            logger.debug("Filtered non-speech / hallucination: %r", raw_de)
            return None

        english = self.translate_with_context(cleaned_de, rolling_history)
        if not english:
            return None

        rolling_history.append(cleaned_de)
        latency_ms = int((time.perf_counter() - t_start) * 1000)
        return cleaned_de, english, latency_ms

    def shutdown(self) -> None:
        self.executor.shutdown(wait=False, cancel_futures=True)


engine = LocalInferenceEngine()


# ---------------------------------------------------------------------------
# Silero VAD Speech Segmenter (Per WebSocket Session)
# ---------------------------------------------------------------------------
@dataclass
class SpeechSegmenter:
    """
    Processes 16 kHz float32 PCM in 512-sample (32 ms) frames via Silero VAD.

    - Pre-speech ring buffer (~224 ms) preserves initial consonants/syllables.
    - Speech starts when VAD probability >= 0.50.
    - Speech ends after ~448 ms of consecutive silence.
    - Segments longer than 9.0 s force-flush immediately so subtitles stay live.
    - Segments shorter than 300 ms are dropped.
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
    in_speech: bool = False
    silent_frame_count: int = 0

    def _vad_probability(self, frame_512: np.ndarray) -> float:
        tensor = torch.from_numpy(frame_512).unsqueeze(0)
        with torch.no_grad():
            prob = self.vad_model(tensor, SAMPLE_RATE)
        return float(prob.item())

    def feed_pcm_int16(self, pcm_bytes: bytes) -> list[np.ndarray]:
        """Accept raw little-endian Int16 PCM bytes and emit completed speech segments."""
        usable_len = len(pcm_bytes) - (len(pcm_bytes) % 2)
        if usable_len <= 0:
            return []

        pcm_int16 = np.frombuffer(pcm_bytes[:usable_len], dtype="<i2")
        audio_f32 = np.clip(
            pcm_int16.astype(np.float32) / 32768.0, -1.0, 1.0
        )

        if self.sample_residual.size > 0:
            buffer = np.concatenate((self.sample_residual, audio_f32))
        else:
            buffer = audio_f32

        completed_segments: list[np.ndarray] = []
        offset = 0
        total = buffer.size

        while offset + VAD_FRAME_SAMPLES <= total:
            frame = buffer[offset : offset + VAD_FRAME_SAMPLES].copy()
            offset += VAD_FRAME_SAMPLES

            prob = self._vad_probability(frame)
            is_speech = prob >= self.threshold

            if not self.in_speech:
                self.pre_speech_buffer.append(frame)
                if is_speech:
                    self.in_speech = True
                    self.silent_frame_count = 0
                    self.speech_frames = list(self.pre_speech_buffer)
                    self.pre_speech_buffer.clear()
            else:
                self.speech_frames.append(frame)
                if is_speech:
                    self.silent_frame_count = 0
                else:
                    self.silent_frame_count += 1

                # Flush after ~450 ms silence
                if self.silent_frame_count >= SILENCE_FLUSH_FRAMES:
                    segment = self._finalize_segment(trim_trailing_silence=True)
                    if segment is not None:
                        completed_segments.append(segment)
                    self.in_speech = False
                    self.silent_frame_count = 0
                    self.speech_frames = []

                # Force-flush at 9 seconds so long dialogue remains responsive
                elif len(self.speech_frames) >= MAX_SPEECH_FRAMES:
                    segment = self._finalize_segment(trim_trailing_silence=False)
                    if segment is not None:
                        completed_segments.append(segment)
                    # Keep a tiny 2-frame tail as pre-roll if speaker continues
                    tail = self.speech_frames[-2:] if len(self.speech_frames) >= 2 else []
                    self.speech_frames = list(tail)
                    self.silent_frame_count = 0

        self.sample_residual = buffer[offset:].copy()
        return completed_segments

    def _finalize_segment(self, trim_trailing_silence: bool) -> np.ndarray | None:
        frames = self.speech_frames
        if trim_trailing_silence and self.silent_frame_count > 4:
            # Keep ~128 ms of natural tail decay while trimming excess silence
            trim_count = self.silent_frame_count - 4
            frames = frames[:-trim_count] if trim_count < len(frames) else frames

        if not frames:
            return None

        segment = np.concatenate(frames)
        if segment.size < MIN_SPEECH_SAMPLES:
            return None
        return segment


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
    title="Local DE -> EN Live Subtitle Server",
    description="100% local Apple Silicon German speech-to-text and English subtitle server.",
    lifespan=lifespan,
)


@app.get("/")
async def serve_index() -> FileResponse:
    """Serve the standalone dark-mode test UI and Document PiP frontend."""
    return FileResponse(STATIC_INDEX_PATH, media_type="text/html; charset=utf-8")


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """
    Receive 16 kHz mono Int16 PCM binary chunks, gate via Silero VAD,
    and stream back JSON subtitle & status messages without blocking.
    """
    await websocket.accept()
    logger.info("WebSocket client connected.")

    if not engine.ready:
        await websocket.send_json(
            {
                "type": "status",
                "state": "loading",
                "detail": "Preloading Silero VAD, mlx-whisper, and opus-mt-de-en...",
            }
        )
        while not engine.ready:
            await asyncio.sleep(0.2)

    session_vad = engine.create_session_vad()
    segmenter = SpeechSegmenter(vad_model=session_vad, threshold=VAD_THRESHOLD)
    rolling_history: deque[str] = deque(maxlen=2)
    segment_queue: asyncio.Queue[np.ndarray | None] = asyncio.Queue(maxsize=8)
    subtitle_counter = 0

    async def safe_send(payload: dict[str, Any]) -> None:
        try:
            await websocket.send_json(payload)
        except Exception:
            pass

    async def transcription_worker() -> None:
        nonlocal subtitle_counter
        loop = asyncio.get_running_loop()

        while True:
            audio_segment = await segment_queue.get()
            if audio_segment is None:
                segment_queue.task_done()
                break

            duration_s = audio_segment.size / SAMPLE_RATE
            await safe_send(
                {
                    "type": "status",
                    "state": "transcribing",
                    "detail": f"Transcribing {duration_s:.1f}s German speech...",
                }
            )

            try:
                output = await loop.run_in_executor(
                    engine.executor,
                    engine.transcribe_and_translate,
                    audio_segment,
                    rolling_history,
                )

                if output is not None:
                    german_text, english_text, latency_ms = output
                    subtitle_counter += 1
                    logger.info(
                        "[#%d | %d ms] DE: %s  ->  EN: %s",
                        subtitle_counter,
                        latency_ms,
                        german_text,
                        english_text,
                    )
                    await safe_send(
                        {
                            "type": "subtitle",
                            "id": subtitle_counter,
                            "de": german_text,
                            "en": english_text,
                            "latency_ms": latency_ms,
                        }
                    )
            except Exception as exc:
                logger.exception("Error during transcription/translation: %s", exc)
            finally:
                segment_queue.task_done()
                if segment_queue.empty():
                    await safe_send(
                        {
                            "type": "status",
                            "state": "listening",
                            "detail": "Listening for German speech (Silero VAD active)...",
                        }
                    )

    worker_task = asyncio.create_task(transcription_worker())

    await safe_send(
        {
            "type": "status",
            "state": "listening",
            "detail": "Listening for German speech (Silero VAD active)...",
        }
    )

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break

            raw_bytes = message.get("bytes")
            if not raw_bytes:
                continue

            segments = segmenter.feed_pcm_int16(raw_bytes)
            for seg in segments:
                if segment_queue.full():
                    # Drop oldest queued segment if hopelessly backlogged so subtitles stay live
                    try:
                        segment_queue.get_nowait()
                        segment_queue.task_done()
                    except asyncio.QueueEmpty:
                        pass
                await segment_queue.put(seg)

    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected.")
    except Exception as exc:
        logger.warning("WebSocket session ended unexpectedly: %s", exc)
    finally:
        # Gracefully stop background worker
        try:
            await segment_queue.put(None)
            await asyncio.wait_for(worker_task, timeout=2.0)
        except Exception:
            worker_task.cancel()
        logger.info("WebSocket session cleaned up.")


if __name__ == "__main__":
    uvicorn.run(
        "server:app",
        host="127.0.0.1",
        port=8765,
        reload=False,
        log_level="info",
    )
