# Untertitel Studio — 100% Local German → English Live Subtitles (Phase 3)

Zero-cost, 100% offline live German speech-to-text and English subtitle pipeline engineered for **Apple Silicon Macs (M1–M5, 16 GB RAM)** on **Python 3.13**. Includes both the FastAPI local inference server and the unpacked Manifest V3 Chrome Extension (`chrome-extension/`).

## Phase 3 Architecture Highlights

- **Selectable Local German STT Engines** (switchable live from the Chrome Extension popup):
  - **`parakeet-tdt-0.6b-v3` (`parakeet-mlx`)** — Default ultra-fast (~80–150 ms) FastConformer-TDT engine with native German support and zero 30-second padding overhead
  - **`whisper-large-v3-turbo-q4` (`mlx-whisper`)** — 4-bit quantized MLX Whisper (~2× faster than FP16) with live `initial_prompt` glossary support for character names and technical terms
  - **`whisper-large-v3-turbo` (`mlx-whisper`)** — Original FP16 Whisper baseline kept selectable
- **Dual-Mode German → English Translation**:
  - **`Helsinki-NLP/opus-mt-de-en`** — Default ultra-fast (~30 ms CPU) translator hardened against 1-word MarianMT hallucinations and prefix-alignment leaks
  - **`mlx-community/Qwen2.5-3B-Instruct-4bit` (`mlx-lm`)** — Optional lazy-loaded idiomatic translator using 2–3 lines of dialogue + glossary context on finalized utterances (while keeping instant Opus-MT for live drafts)
- **Energy-Valley Speech Segmentation & Priority Scheduling**:
  - Silero VAD (ONNX Runtime, 512-sample / 32 ms frames, 0.50 threshold)
  - 224 ms pre-roll, 192 ms micro-pause early split (after 2.82 s), 288 ms trailing silence flush, and 6.0 s hard cap with 384 ms backward **RMS energy-valley cut** and **zero duplicate overlap tail**
  - `asyncio.PriorityQueue` ensures finalized utterances preempt stale live drafts
- **Structured Telemetry & Efficiency**:
  - Client-side RMS silence gate inside `worklet.js` (352 ms hang-time) pauses PCM streaming during silence/paused video
  - Per-session JSONL telemetry written to `logs/session_YYYYMMDD_HHMMSS.jsonl` (`stt_ms`, `mt_ms`, `queue_ms`, `audio_duration_ms`, filtered hallucinations, skipped drafts)

---

## Exact Setup & Run Commands (macOS Apple Silicon, Python 3.13)

### 1. Create and activate the virtual environment

```bash
python3 -m venv venv
source venv/bin/activate
python3 --version  # Verify Python 3.13.x on arm64
```

### 2. Upgrade pip and install dependencies

```bash
pip install --upgrade pip
pip install -r requirements.txt
```

> **Note for Python 3.13**: `requirements.txt` intentionally excludes `webrtcvad` and `argostranslate`.

### 3. Start the local server

```bash
python server.py
```

Optional environment variable overrides before launch:
```bash
SUBTITLE_STT_ENGINE=parakeet SUBTITLE_MT_ENGINE=opus python server.py
```

---

## Loading the Phase 3 Chrome Extension

1. Open `chrome://extensions` in Google Chrome or Brave.
2. Enable **Developer mode** (top right) and click **Load unpacked**.
3. Select the **`chrome-extension/`** folder.
4. Open any German YouTube or anime tab, click the **Untertitel Studio** toolbar icon, choose your STT engine / translator / optional glossary terms, and click **Start Subtitles**.
