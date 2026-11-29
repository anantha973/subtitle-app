# Untertitel Studio — 100% Local German → English Live Subtitles (Phase 1)

Zero-cost, 100% offline live German speech-to-text and English subtitle server engineered for **Apple Silicon Macs (M1–M5, 16 GB RAM)** on **Python 3.13**. No cloud APIs, API keys, or subscriptions required.

## Stack Overview

- **Backend**: FastAPI + Uvicorn (`http://localhost:8765`)
- **Voice Activity Detection**: Silero VAD (`silero-vad` with ONNX Runtime + PyTorch fallback), 512-sample (32 ms) frames at 16 kHz, 0.50 threshold, 224 ms pre-roll buffer, 448 ms silence flush, 9 s max segment flush
- **German Speech-to-Text**: `mlx-whisper` running `mlx-community/whisper-large-v3-turbo` natively on Apple Silicon GPU/Metal (`language="de"`, `condition_on_previous_text=False`)
- **German → English Translation**: Local Hugging Face `transformers` (`Helsinki-NLP/opus-mt-de-en`, `sentencepiece`, `sacremoses`) with punctuation normalization and rolling clause context
- **Frontend**: Standalone dark-mode Cinema Obsidian UI with inline `Blob` `AudioWorklet` (48 kHz → 16 kHz mono Int16 PCM) and Chrome **Document Picture-in-Picture** frosted floating subtitle window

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

> **Note for Python 3.13**: `requirements.txt` intentionally avoids `webrtcvad` and `argostranslate`, which frequently fail native compilation on Python 3.13 arm64.

### 3. Start the local server

```bash
python server.py
```

Or run directly with Uvicorn:

```bash
uvicorn server:app --host 127.0.0.1 --port 8765
```

On first launch, the server downloads and warms up:
1. Silero VAD (~2 MB)
2. `mlx-community/whisper-large-v3-turbo` (~1.6 GB)
3. `Helsinki-NLP/opus-mt-de-en` (~300 MB)

Wait until the terminal prints:
`All models preloaded in X.XXs. Open http://localhost:8765 in Chrome.`

---

## Using the Live Subtitle UI in Google Chrome

1. Open **`http://localhost:8765`** in **Google Chrome** (Chrome 116+ is required for the Document Picture-in-Picture API).
2. Click **"1. Capture Browser Tab Audio"**.
3. In Chrome's share sheet, select the **Chrome Tab** playing your German anime or video and ensure **"Also share tab audio"** is checked.
4. Click **"2. Pop Out Floating Subtitle Window"** to launch the frosted always-on-top overlay over your video player.
5. Use the toolbar controls inside either window to:
   - Resize text with **A− / A+**
   - Toggle **Last 5 Lines** history mode
   - Toggle **Blur English** for active German listening practice (hover over the blurred English line to reveal it)
   - **Copy Transcript** or **Clear** from the main page log

---

## Tuning Tips

- **Noisy anime soundtracks**: Adjust `VAD_THRESHOLD` in `server.py` (default `0.50`; raise to `0.60–0.65` for loud action scenes, or lower to `0.38` for quiet dialogue).
- **Memory footprint**: Total unified memory usage at runtime is ~2.2–2.8 GB, leaving ample headroom on a 16 GB Apple Silicon Mac alongside Chrome and video playback.
