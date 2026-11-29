import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  History,
  Minus,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  Square,
  Trash2,
} from "lucide-react";
import { DEMO_DIALOGUE_SCRIPT } from "../data/projectBundle";
import { FloatingOverlayFallback, SubtitleItem } from "./FloatingOverlayFallback";

declare global {
  interface Window {
    documentPictureInPicture?: {
      requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
    };
  }
}

type RunMode = "demo" | "local";
type PipelineStatus = "idle" | "loading" | "listening" | "transcribing" | "error";

const WORKLET_CODE = `
class Pcm16kDownsamplerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.chunkSamples = opts.chunkSamples || 512;
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.prevSample = 0;
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.rmsAcc = 0;
    this.rmsCount = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    const frames = ch0.length;
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      const s = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
      mono[i] = s;
      this.rmsAcc += s * s;
      this.rmsCount += 1;
    }
    let pos = this.phase;
    while (pos < frames) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? this.prevSample : mono[idx - 1];
      const s1 = mono[idx];
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.outBuf[this.outIdx++] = clamped < 0
        ? Math.round(clamped * 32768)
        : Math.round(clamped * 32767);
      if (this.outIdx >= this.chunkSamples) {
        const copy = this.outBuf.buffer.slice(0);
        const rms = Math.sqrt(this.rmsAcc / Math.max(1, this.rmsCount));
        this.port.postMessage({ pcm: copy, rms }, [copy]);
        this.outIdx = 0;
        this.rmsAcc = 0;
        this.rmsCount = 0;
      }
      pos += this.ratio;
    }
    this.phase = pos - frames;
    this.prevSample = frames > 0 ? mono[frames - 1] : this.prevSample;
    return true;
  }
}
registerProcessor("pcm16k-downsampler", Pcm16kDownsamplerProcessor);
`;

function formatClock(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const LiveConsoleView: React.FC = () => {
  const [runMode, setRunMode] = useState<RunMode>("demo");
  const [isActive, setIsActive] = useState(false);
  const [statusKind, setStatusKind] = useState<PipelineStatus>("idle");
  const [statusText, setStatusText] = useState("Idle · Ready to preview or connect");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [pcmMeta, setPcmMeta] = useState("16 kHz mono Int16");

  const [subtitles, setSubtitles] = useState<SubtitleItem[]>([]);
  const [fontSize, setFontSize] = useState(24);
  const [showHistory5, setShowHistory5] = useState(false);
  const [blurEnglish, setBlurEnglish] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const [fallbackOverlayOpen, setFallbackOverlayOpen] = useState(false);
  const [nativePipOpen, setNativePipOpen] = useState(false);

  const pipWindowRef = useRef<Window | null>(null);
  const demoTimersRef = useRef<number[]>([]);
  const demoIndexRef = useRef(0);
  const nextIdRef = useRef(1);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  // Local WebSocket + AudioWorklet refs
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const visibleItems = showHistory5 ? subtitles.slice(-5) : subtitles.slice(-1);

  const syncNativePipDom = useCallback(
    (
      items: SubtitleItem[],
      currentFontSize: number,
      currentHistory: boolean,
      currentBlur: boolean,
      currentStatusKind: PipelineStatus,
      currentStatusText: string
    ) => {
      const pipWin = pipWindowRef.current;
      if (!pipWin || pipWin.closed) return;
      const doc = pipWin.document;

      const dot = doc.getElementById("pipStatusDot");
      const txt = doc.getElementById("pipStatusText");
      if (dot) dot.className = `pip-dot ${currentStatusKind}`;
      if (txt) txt.textContent = currentStatusText;

      const histBtn = doc.getElementById("pipHistoryBtn");
      const blurBtn = doc.getElementById("pipBlurBtn");
      if (histBtn) histBtn.classList.toggle("active", currentHistory);
      if (blurBtn) blurBtn.classList.toggle("active", currentBlur);

      const content = doc.getElementById("pipContent");
      if (!content) return;

      const sliced = currentHistory ? items.slice(-5) : items.slice(-1);
      if (sliced.length === 0) {
        content.innerHTML = `<div class="stage-empty"><strong>Waiting for German speech</strong>Start preview or tab capture to see live subtitles.</div>`;
        return;
      }

      const enSize = Math.max(13, Math.round(currentFontSize * 0.72));
      content.innerHTML = sliced
        .map((item, idx) => {
          const isLatest = idx === sliced.length - 1;
          return `
            <div class="subtitle-entry ${isLatest ? "" : "history-dim"}">
              <p class="subtitle-de" style="font-size: ${isLatest ? currentFontSize : Math.max(14, currentFontSize - 5)}px;">${escapeHtml(item.de)}</p>
              <p class="subtitle-en ${currentBlur ? "blurred" : ""}" style="font-size: ${isLatest ? enSize : Math.max(12, enSize - 3)}px;">${escapeHtml(item.en)}</p>
            </div>
          `;
        })
        .join("");
      content.scrollTop = content.scrollHeight;
    },
    []
  );

  useEffect(() => {
    syncNativePipDom(subtitles, fontSize, showHistory5, blurEnglish, statusKind, statusText);
  }, [subtitles, fontSize, showHistory5, blurEnglish, statusKind, statusText, syncNativePipDom]);

  // Auto-scroll transcript list smoothly when near bottom
  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [subtitles]);

  const clearDemoTimers = useCallback(() => {
    demoTimersRef.current.forEach((id) => window.clearTimeout(id));
    demoTimersRef.current = [];
  }, []);

  const stopLocalCapture = useCallback(() => {
    if (workletRef.current) {
      workletRef.current.disconnect();
      workletRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }
  }, []);

  const stopSession = useCallback(() => {
    clearDemoTimers();
    stopLocalCapture();
    setIsActive(false);
    setAudioLevel(0);
    setPcmMeta("16 kHz mono Int16");
    setStatusKind("idle");
    setStatusText("Idle · Ready to preview or connect");
  }, [clearDemoTimers, stopLocalCapture]);

  useEffect(() => {
    return () => {
      clearDemoTimers();
      stopLocalCapture();
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
    };
  }, [clearDemoTimers, stopLocalCapture]);

  const scheduleNextDemoLine = useCallback(() => {
    const line = DEMO_DIALOGUE_SCRIPT[demoIndexRef.current % DEMO_DIALOGUE_SCRIPT.length];
    demoIndexRef.current += 1;

    setStatusKind("listening");
    setStatusText("Silero VAD listening · Speech detected (0.87)");

    // Animate realistic speech energy bar while speaking
    let ticks = 0;
    const meterInterval = window.setInterval(() => {
      ticks += 1;
      const wave = 24 + Math.round(Math.abs(Math.sin(ticks * 0.7)) * 54 + Math.random() * 14);
      setAudioLevel(Math.min(96, wave));
    }, 110);
    demoTimersRef.current.push(meterInterval);

    const tTranscribe = window.setTimeout(() => {
      window.clearInterval(meterInterval);
      setAudioLevel(8);
      setStatusKind("transcribing");
      setStatusText(`mlx-whisper + opus-mt-de-en · ${(line.vadDurationMs / 1000).toFixed(1)}s segment`);
    }, 1500);
    demoTimersRef.current.push(tTranscribe);

    const tEmit = window.setTimeout(() => {
      const id = nextIdRef.current++;
      setSubtitles((prev) => [
        ...prev,
        {
          id,
          de: line.de,
          en: line.en,
          latency_ms: line.latency_ms,
          time: formatClock(new Date()),
        },
      ]);
      setStatusKind("listening");
      setStatusText("Listening for German speech (Silero VAD active)");

      const tNext = window.setTimeout(() => {
        scheduleNextDemoLine();
      }, 1700);
      demoTimersRef.current.push(tNext);
    }, 1500 + Math.max(320, line.latency_ms + 140));
    demoTimersRef.current.push(tEmit);
  }, []);

  const startDemoPreview = useCallback(() => {
    setErrorMsg(null);
    clearDemoTimers();
    setIsActive(true);
    setPcmMeta("48 kHz → 16 kHz Int16 (Simulated)");
    scheduleNextDemoLine();
  }, [clearDemoTimers, scheduleNextDemoLine]);

  const startLocalMacCapture = useCallback(async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        setStatusKind("error");
        setStatusText("No tab audio shared");
        setErrorMsg(
          'No audio track was captured. Choose your German video Chrome tab and make sure "Also share tab audio" is checked.'
        );
        return;
      }

      // Disable video track without stopping it so Chrome keeps tab audio capture alive
      stream.getVideoTracks().forEach((track) => {
        track.enabled = false;
      });

      const ws = new WebSocket("ws://localhost:8765/ws");
      ws.binaryType = "arraybuffer";

      const audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }

      const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
      const workletUrl = URL.createObjectURL(blob);
      await audioCtx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);

      const audioOnlyStream = new MediaStream(audioTracks);
      const source = audioCtx.createMediaStreamSource(audioOnlyStream);
      const workletNode = new AudioWorkletNode(audioCtx, "pcm16k-downsampler", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        processorOptions: {
          targetSampleRate: 16000,
          chunkSamples: 512,
        },
      });

      source.connect(workletNode);
      workletNode.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
        const { pcm, rms } = event.data;
        setAudioLevel(Math.min(100, Math.round(rms * 380)));
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(pcm);
        }
      };

      ws.onopen = () => {
        setPcmMeta(`${Math.round(audioCtx.sampleRate / 1000)} kHz → 16 kHz Int16`);
        setStatusKind("listening");
        setStatusText("Connected to localhost:8765 · Streaming PCM");
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === "subtitle") {
            setSubtitles((prev) => [
              ...prev,
              {
                id: msg.id ?? nextIdRef.current++,
                de: msg.de,
                en: msg.en,
                latency_ms: msg.latency_ms ?? 0,
                time: formatClock(new Date()),
              },
            ]);
          } else if (msg.type === "status") {
            setStatusKind(msg.state || "listening");
            setStatusText(msg.detail || msg.state);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setErrorMsg(
          "Could not reach ws://localhost:8765/ws. Start server.py on your Mac first (see Mac Setup), or switch to Interactive Preview mode."
        );
        setStatusKind("error");
        setStatusText("Local server unreachable on localhost:8765");
      };

      ws.onclose = () => {
        stopLocalCapture();
        setIsActive(false);
        setAudioLevel(0);
      };

      audioTracks[0].addEventListener("ended", () => {
        stopSession();
      });

      streamRef.current = stream;
      audioCtxRef.current = audioCtx;
      workletRef.current = workletNode;
      wsRef.current = ws;
      setIsActive(true);
    } catch (err) {
      const errorObj = err as Error;
      if (errorObj?.name === "NotAllowedError") {
        setStatusKind("idle");
        setStatusText("Tab audio selection cancelled");
        return;
      }
      setErrorMsg(`Unable to capture tab audio: ${errorObj?.message || String(err)}`);
      setStatusKind("error");
      setStatusText("Capture error");
    }
  }, [stopLocalCapture, stopSession]);

  const handlePrimaryCaptureToggle = () => {
    if (isActive) {
      stopSession();
    } else if (runMode === "demo") {
      startDemoPreview();
    } else {
      startLocalMacCapture();
    }
  };

  const handleSwitchMode = (nextMode: RunMode) => {
    if (nextMode === runMode) return;
    stopSession();
    setErrorMsg(null);
    setRunMode(nextMode);
  };

  const handleOpenPip = async () => {
    setErrorMsg(null);

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.focus();
      return;
    }

    // Try native Chrome Document Picture-in-Picture first
    if (window.documentPictureInPicture) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 660,
          height: 220,
        });
        pipWindowRef.current = pipWin;
        setNativePipOpen(true);

        const style = pipWin.document.createElement("style");
        style.textContent = `
          * { box-sizing: border-box; }
          html, body {
            margin: 0; padding: 0; height: 100%;
            background: rgba(10, 12, 16, 0.84);
            backdrop-filter: blur(14px);
            -webkit-backdrop-filter: blur(14px);
            color: #f4f6fa;
            font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
            overflow: hidden;
          }
          .pip-shell {
            height: 100%; display: flex; flex-direction: column;
            border: 1px solid rgba(255,255,255,0.1);
            background: linear-gradient(180deg, rgba(17,21,28,0.82), rgba(10,12,16,0.92));
          }
          .pip-bar {
            display: flex; align-items: center; justify-content: space-between;
            gap: 8px; padding: 8px 14px; border-bottom: 1px solid rgba(255,255,255,0.08);
            font-size: 11px; color: #8b9bb4; user-select: none;
          }
          .pip-status { display: inline-flex; align-items: center; gap: 7px; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .pip-dot { width: 7px; height: 7px; border-radius: 999px; background: #6e7c91; flex-shrink: 0; }
          .pip-dot.listening { background: #10b981; }
          .pip-dot.transcribing, .pip-dot.loading { background: #f59e0b; }
          .pip-dot.error { background: #ef4444; }
          .pip-tools { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
          .pip-btn {
            background: rgba(255,255,255,0.06); color: #cbd5e1;
            border: 1px solid rgba(255,255,255,0.1); border-radius: 6px;
            padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer;
          }
          .pip-btn:hover { background: rgba(255,255,255,0.12); color: #fff; }
          .pip-btn.active { background: rgba(59,130,246,0.22); border-color: rgba(59,130,246,0.5); color: #93c5fd; }
          #pipContent { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; justify-content: center; gap: 12px; }
          .subtitle-entry.history-dim { opacity: 0.45; }
          .subtitle-de { font-weight: 600; color: #f8fafc; line-height: 1.32; letter-spacing: 0.01em; margin: 0; }
          .subtitle-en { font-family: "DM Sans", -apple-system, sans-serif; color: #a3b1c6; line-height: 1.4; margin: 5px 0 0; transition: filter 140ms ease, opacity 140ms ease; }
          .subtitle-en.blurred { filter: blur(7px); opacity: 0.6; user-select: none; }
          .subtitle-en.blurred:hover { filter: blur(0px); opacity: 1; }
          .stage-empty { text-align: center; color: #7d8da6; font-size: 13px; line-height: 1.5; }
          .stage-empty strong { display: block; color: #cbd5e1; margin-bottom: 3px; }
        `;
        pipWin.document.head.appendChild(style);
        pipWin.document.body.innerHTML = `
          <div class="pip-shell">
            <div class="pip-bar">
              <div class="pip-status">
                <span id="pipStatusDot" class="pip-dot"></span>
                <span id="pipStatusText">Floating Subtitles</span>
              </div>
              <div class="pip-tools">
                <button id="pipMinusBtn" class="pip-btn" type="button">A−</button>
                <button id="pipPlusBtn" class="pip-btn" type="button">A+</button>
                <button id="pipHistoryBtn" class="pip-btn" type="button">5 Lines</button>
                <button id="pipBlurBtn" class="pip-btn" type="button">Blur EN</button>
              </div>
            </div>
            <div id="pipContent"></div>
          </div>
        `;

        pipWin.document.getElementById("pipMinusBtn")?.addEventListener("click", () => {
          setFontSize((s) => Math.max(16, s - 2));
        });
        pipWin.document.getElementById("pipPlusBtn")?.addEventListener("click", () => {
          setFontSize((s) => Math.min(44, s + 2));
        });
        pipWin.document.getElementById("pipHistoryBtn")?.addEventListener("click", () => {
          setShowHistory5((h) => !h);
        });
        pipWin.document.getElementById("pipBlurBtn")?.addEventListener("click", () => {
          setBlurEnglish((b) => !b);
        });

        pipWin.addEventListener("pagehide", () => {
          pipWindowRef.current = null;
          setNativePipOpen(false);
        });

        syncNativePipDom(subtitles, fontSize, showHistory5, blurEnglish, statusKind, statusText);
        return;
      } catch {
        // Iframe sandbox or non-top-level context blocks native Document PiP; fall through gracefully
      }
    }

    // Open interactive draggable frosted-glass overlay inside viewport
    setFallbackOverlayOpen(true);
  };

  const handleCopyTranscript = async () => {
    if (subtitles.length === 0) return;
    const text = subtitles
      .map((s) => `[${s.time}] DE: ${s.de}\n           EN: ${s.en}`)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1500);
    } catch {
      setErrorMsg("Clipboard write was blocked by browser permissions.");
    }
  };

  const statusDotColor =
    statusKind === "listening"
      ? "bg-emerald-500"
      : statusKind === "transcribing" || statusKind === "loading"
        ? "bg-amber-500"
        : statusKind === "error"
          ? "bg-red-500"
          : "bg-slate-500";

  const enSize = Math.max(13, Math.round(fontSize * 0.72));

  return (
    <div className="space-y-6">
      {/* Control Header & Mode Switch */}
      <section className="pb-6 border-b border-white/8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8b9bb4]">
            <span>Apple Silicon Local Pipeline</span>
            <span aria-hidden="true">·</span>
            <span>Silero VAD 0.50</span>
            <span aria-hidden="true">·</span>
            <span>mlx-whisper large-v3-turbo</span>
            <span aria-hidden="true">·</span>
            <span>Helsinki-NLP/opus-mt-de-en</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F6FA] [text-wrap:balance]">
            German → English Live Subtitle Console
          </h1>
          <p className="text-sm text-[#A3B1C6] leading-relaxed">
            {runMode === "demo" ? (
              <>
                Test the frosted Picture-in-Picture overlay, active-listening English blur, and
                live transcript right here — or switch to{" "}
                <strong className="text-[#F4F6FA] font-medium">Local Mac (localhost:8765)</strong>{" "}
                once <code className="font-mono-tabular text-xs text-slate-200">server.py</code> is
                running on your Mac.
              </>
            ) : (
              <>
                Click <strong className="text-[#F4F6FA] font-medium">1. Capture Browser Tab Audio</strong>,
                select your German anime or video Chrome tab, and keep{" "}
                <strong className="text-[#F4F6FA] font-medium">“Also share tab audio”</strong> checked.
                Video frames stay disabled while audio streams locally to{" "}
                <code className="font-mono-tabular text-xs text-slate-200">ws://localhost:8765/ws</code>.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-3 shrink-0">
          {/* Segmented Mode Control (workspace toolbar, not in header) */}
          <div
            className="inline-flex items-center p-1 rounded-lg bg-[#11151C] border border-white/8"
            role="tablist"
            aria-label="Preview mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={runMode === "demo"}
              onClick={() => handleSwitchMode("demo")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                runMode === "demo"
                  ? "bg-white/10 text-white"
                  : "text-[#8b9bb4] hover:text-slate-200"
              }`}
            >
              Interactive Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={runMode === "local"}
              onClick={() => handleSwitchMode("local")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                runMode === "local"
                  ? "bg-white/10 text-white"
                  : "text-[#8b9bb4] hover:text-slate-200"
              }`}
            >
              Local Mac (localhost:8765)
            </button>
          </div>

          {/* Primary Launch Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handlePrimaryCaptureToggle}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isActive
                  ? "bg-red-500/15 text-red-300 border border-red-500/35 hover:bg-red-500/25"
                  : "bg-[#3B82F6] text-white hover:bg-[#2563EB]"
              }`}
            >
              {isActive ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  {runMode === "demo" ? "Stop Dialogue Preview" : "Stop Tab Audio Capture"}
                </>
              ) : runMode === "demo" ? (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  1. Play German Dialogue Preview
                </>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  1. Capture Browser Tab Audio
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenPip}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-[#11151C] text-[#F4F6FA] border border-white/14 hover:bg-[#171C26] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <PictureInPicture2 className="w-4 h-4 text-blue-400" />
              {nativePipOpen || fallbackOverlayOpen
                ? "2. Focus Floating Window"
                : "2. Pop Out Floating Subtitle Window"}
            </button>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-200 leading-relaxed"
        >
          {errorMsg}
        </div>
      )}

      {/* Cinema Obsidian Live Subtitle Stage */}
      <section className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-4">
          {/* Live Pipeline Telemetry (real state, paired dot + text) */}
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#A3B1C6]">
            <div className="inline-flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`} />
              <span className="font-medium text-slate-200">{statusText}</span>
            </div>
            <span className="text-white/15 hidden sm:inline" aria-hidden="true">
              |
            </span>
            <div className="inline-flex items-center gap-2.5">
              <span className="text-[#6E7C91]">Audio</span>
              <div className="w-24 h-1.5 rounded-full bg-white/8 overflow-hidden">
                <div
                  className="h-full bg-[#3B82F6] rounded-full transition-[width] duration-75"
                  style={{ width: `${audioLevel}%` }}
                />
              </div>
              <span className="font-mono-tabular text-[#6E7C91]">{pcmMeta}</span>
            </div>
          </div>

          {/* Display Controls synced with Document PiP */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-white/10 bg-[#0A0C10]/60">
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.max(16, s - 2))}
                aria-label="Decrease subtitle font size"
                className="px-2.5 py-1.5 text-xs text-[#A3B1C6] hover:text-white transition-colors"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-xs font-mono-tabular text-[#A3B1C6] min-w-[44px] text-center">
                {fontSize}px
              </span>
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.min(44, s + 2))}
                aria-label="Increase subtitle font size"
                className="px-2.5 py-1.5 text-xs text-[#A3B1C6] hover:text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowHistory5((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                showHistory5
                  ? "border-blue-500/45 bg-blue-500/15 text-blue-300"
                  : "border-white/10 bg-transparent text-[#A3B1C6] hover:text-white hover:border-white/20"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Last 5 Lines
            </button>

            <button
              type="button"
              onClick={() => setBlurEnglish((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                blurEnglish
                  ? "border-blue-500/45 bg-blue-500/15 text-blue-300"
                  : "border-white/10 bg-transparent text-[#A3B1C6] hover:text-white hover:border-white/20"
              }`}
            >
              {blurEnglish ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              Blur English
            </button>
          </div>
        </div>

        {/* Active Subtitle Display Surface */}
        <div
          className="min-h-[224px] px-7 py-10 flex flex-col justify-center gap-4"
          style={{
            background:
              "radial-gradient(ellipse at 50% 0%, rgba(59,130,246,0.07), rgba(17,21,28,0) 68%)",
          }}
        >
          {visibleItems.length === 0 ? (
            <div className="text-center py-6 space-y-1.5">
              <p className="text-sm font-medium text-[#CBD5E1]">Waiting for German speech</p>
              <p className="text-xs text-[#6E7C91] max-w-md mx-auto leading-relaxed">
                Click step 1 above to stream live dialogue, then pop out the frosted floating
                Picture-in-Picture window to test active-listening hover reveal.
              </p>
            </div>
          ) : (
            visibleItems.map((item, idx) => {
              const isLatest = idx === visibleItems.length - 1;
              return (
                <div
                  key={item.id}
                  className={`transition-opacity duration-150 ${
                    isLatest ? "opacity-100" : "opacity-45"
                  }`}
                >
                  <p
                    className="font-display font-semibold text-[#F4F6FA] leading-snug tracking-[0.01em]"
                    style={{
                      fontSize: `${isLatest ? fontSize : Math.max(15, fontSize - 5)}px`,
                    }}
                  >
                    {item.de}
                  </p>
                  <p
                    title={blurEnglish ? "Hover to reveal English translation" : undefined}
                    className={`mt-1.5 text-[#A3B1C6] leading-relaxed transition-[filter,opacity] duration-150 ${
                      blurEnglish
                        ? "blur-[7px] opacity-60 hover:blur-none hover:opacity-100 select-none cursor-pointer"
                        : ""
                    }`}
                    style={{
                      fontSize: `${isLatest ? enSize : Math.max(13, enSize - 3)}px`,
                    }}
                  >
                    {item.en}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Scrolling Live Transcript Log */}
      <section className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h2 className="font-display text-sm font-semibold text-[#F4F6FA]">Live Transcript</h2>
            <span className="font-mono-tabular text-xs text-[#6E7C91]">
              {subtitles.length} {subtitles.length === 1 ? "line" : "lines"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={subtitles.length === 0}
              onClick={handleCopyTranscript}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {copiedTranscript ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Transcript
                </>
              )}
            </button>
            <button
              type="button"
              disabled={subtitles.length === 0}
              onClick={() => setSubtitles([])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-red-300 hover:border-red-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
        </div>

        <div ref={transcriptScrollRef} className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05]">
          {subtitles.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-[#6E7C91]">
              Captured German utterances and their English translations will log here with
              end-to-end inference latency.
            </div>
          ) : (
            subtitles.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3.5 grid grid-cols-1 sm:grid-cols-[76px_1fr_80px] gap-1.5 sm:gap-4 items-baseline hover:bg-white/[0.02] transition-colors"
              >
                <span className="font-mono-tabular text-xs text-[#6E7C91]">{item.time}</span>
                <div className="space-y-0.5 min-w-0">
                  <p className="font-display text-sm font-medium text-[#F4F6FA] leading-snug">
                    {item.de}
                  </p>
                  <p className="text-sm text-[#A3B1C6] leading-snug">{item.en}</p>
                </div>
                <span className="font-mono-tabular text-xs text-[#6E7C91] sm:text-right">
                  {item.latency_ms} ms
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {fallbackOverlayOpen && (
        <FloatingOverlayFallback
          visibleItems={visibleItems}
          fontSize={fontSize}
          showHistory5={showHistory5}
          blurEnglish={blurEnglish}
          statusKind={statusKind}
          statusText={statusText}
          onFontDelta={(delta) => setFontSize((s) => Math.max(16, Math.min(44, s + delta)))}
          onToggleHistory={() => setShowHistory5((h) => !h)}
          onToggleBlur={() => setBlurEnglish((b) => !b)}
          onClose={() => setFallbackOverlayOpen(false)}
        />
      )}
    </div>
  );
};
