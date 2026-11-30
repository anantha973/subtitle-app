import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderArchive,
  Maximize2,
  Minimize2,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  WifiOff,
} from "lucide-react";
import {
  CHROME_EXTENSION_FILES,
  EXTENSION_DEMO_CUES,
} from "../data/extensionBundle";
import { downloadTextFile } from "../utils/zipBuilder";

interface ExtensionStudioViewProps {
  onDownloadExtensionZip: () => void;
}

type SttEngineOption = "parakeet" | "whisper-q4" | "whisper-fp16";
type MtEngineOption = "opus" | "mlx-llm";

interface SimTranscriptLine {
  id: number;
  de: string;
  en: string;
  latency_ms: number;
  stt_ms: number;
  mt_ms: number;
  queue_ms: number;
  time: string;
}

const STT_LATENCY_PROFILES: Record<SttEngineOption, { label: string; baseMs: number }> = {
  parakeet: { label: "Parakeet TDT v3", baseMs: 98 },
  "whisper-q4": { label: "Whisper Turbo Q4", baseMs: 205 },
  "whisper-fp16": { label: "Whisper Turbo FP16", baseMs: 438 },
};

const MT_LATENCY_PROFILES: Record<MtEngineOption, { label: string; baseMs: number }> = {
  opus: { label: "Opus-MT", baseMs: 28 },
  "mlx-llm": { label: "Qwen 2.5 3B 4-bit", baseMs: 145 },
};

function formatClock(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

function formatVideoTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const ExtensionStudioView: React.FC<ExtensionStudioViewProps> = ({
  onDownloadExtensionZip,
}) => {
  // Interactive Extension Simulator State
  const [capturing, setCapturing] = useState(true);
  const [serverOffline, setServerOffline] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoSeconds, setVideoSeconds] = useState(14);
  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const [simulatedFullscreen, setSimulatedFullscreen] = useState(false);

  // Phase 3 Engine & Glossary Controls
  const [sttEngine, setSttEngine] = useState<SttEngineOption>("parakeet");
  const [mtEngine, setMtEngine] = useState<MtEngineOption>("opus");
  const [glossary, setGlossary] = useState("Noradrenalin, Elvanse, Kurzgesagt");

  const [statusState, setStatusState] = useState<
    "idle" | "listening" | "transcribing" | "offline"
  >("listening");
  const [statusDetail, setStatusDetail] = useState(
    "Listening (parakeet · opus)"
  );

  const [lastMetrics, setLastMetrics] = useState({
    latency_ms: 126,
    stt_ms: 98,
    mt_ms: 28,
    queue_ms: 0,
  });

  const [transcript, setTranscript] = useState<SimTranscriptLine[]>([
    {
      id: 100,
      de: "Die letzte Fähre nach Norden hat gerade abgelegt.",
      en: "The last ferry heading north has just departed.",
      latency_ms: 126,
      stt_ms: 98,
      mt_ms: 28,
      queue_ms: 0,
      time: formatClock(new Date()),
    },
  ]);
  const [draft, setDraft] = useState<{ de: string; en: string; latency_ms: number } | null>(
    null
  );

  // Overlay persisted preferences simulator
  const [fontSize, setFontSize] = useState(21);
  const [showLast3, setShowLast3] = useState(false);
  const [blurEnglish, setBlurEnglish] = useState(false);
  const [autoFade, setAutoFade] = useState(true);
  const [idleFaded, setIdleFaded] = useState(false);
  const [overlayHovered, setOverlayHovered] = useState(false);
  const [overlayHidden, setOverlayHidden] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  // File inspector state
  const [selectedFileId, setSelectedFileId] = useState(CHROME_EXTENSION_FILES[0].id);
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);

  const cueIndexRef = useRef(0);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const dragMovedRecentlyRef = useRef(false);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);

  const activeFile =
    CHROME_EXTENSION_FILES.find((f) => f.id === selectedFileId) ??
    CHROME_EXTENSION_FILES[0];

  // Simulated video clock
  useEffect(() => {
    if (!videoPlaying) return;
    const id = window.setInterval(() => {
      setVideoSeconds((prev) => (prev >= 120 ? 0 : prev + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [videoPlaying]);

  // Simulated 7s idle auto-fade when video paused and autoFade enabled
  useEffect(() => {
    setIdleFaded(false);
    if (!autoFade || overlayHovered || videoPlaying || draft || serverOffline || !capturing) {
      return;
    }
    const timer = window.setTimeout(() => {
      setIdleFaded(true);
    }, 3500); // Shortened to 3.5s in demo so user can observe auto-fade easily when paused
    return () => window.clearTimeout(timer);
  }, [autoFade, overlayHovered, videoPlaying, draft, serverOffline, capturing, transcript.length]);

  // Simulated subtitle_draft -> subtitle finalized stream with engine-accurate latency
  useEffect(() => {
    if (!capturing) {
      setStatusState("idle");
      setStatusDetail("Stopped · Click Start Subtitles");
      setDraft(null);
      return;
    }

    if (serverOffline) {
      setStatusState("offline");
      setStatusDetail("Server Offline — run python server.py (retrying every 2s)");
      setDraft(null);
      return;
    }

    if (!videoPlaying) {
      setStatusState("listening");
      setStatusDetail("RMS silence gate active · Zero PCM sent while paused");
      return;
    }

    let cancelled = false;
    const timers: number[] = [];

    const runCue = () => {
      if (cancelled) return;
      const cue = EXTENSION_DEMO_CUES[cueIndexRef.current % EXTENSION_DEMO_CUES.length];
      cueIndexRef.current += 1;

      const sttBase = STT_LATENCY_PROFILES[sttEngine].baseMs;
      const mtBase = MT_LATENCY_PROFILES[mtEngine].baseMs;

      setStatusState("transcribing");
      setStatusDetail(`Live draft (${sttEngine} · opus)`);

      cue.draftSteps.forEach((step, idx) => {
        const t = window.setTimeout(() => {
          if (cancelled) return;
          const draftStt = Math.max(60, Math.round(sttBase * 0.85 + (idx * 14)));
          const draftMt = 26;
          setDraft({ ...step, latency_ms: draftStt + draftMt });
          setLastMetrics({
            latency_ms: draftStt + draftMt,
            stt_ms: draftStt,
            mt_ms: draftMt,
            queue_ms: 0,
          });
        }, 550 + idx * 950);
        timers.push(t);
      });

      const finalizeDelay = 550 + cue.draftSteps.length * 950 + 650;
      const tFinal = window.setTimeout(() => {
        if (cancelled) return;
        const jitter = (cue.id % 17) - 8;
        const sttMs = Math.max(65, sttBase + jitter);
        const mtMs = Math.max(20, mtBase + Math.round(jitter * 0.4));
        const totalMs = sttMs + mtMs;

        setDraft(null);
        setLastMetrics({ latency_ms: totalMs, stt_ms: sttMs, mt_ms: mtMs, queue_ms: 0 });
        setTranscript((prev) => [
          ...prev,
          {
            id: Date.now() + cue.id,
            de: cue.final.de,
            en: cue.final.en,
            latency_ms: totalMs,
            stt_ms: sttMs,
            mt_ms: mtMs,
            queue_ms: 0,
            time: formatClock(new Date()),
          },
        ]);
        setStatusState("listening");
        setStatusDetail(`Listening (${sttEngine} · ${mtEngine})`);

        const tNext = window.setTimeout(() => {
          runCue();
        }, 1800);
        timers.push(tNext);
      }, finalizeDelay);
      timers.push(tFinal);
    };

    const initialTimer = window.setTimeout(runCue, 600);
    timers.push(initialTimer);

    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [capturing, serverOffline, videoPlaying, sttEngine, mtEngine]);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: dragOffset.x,
      origY: dragOffset.y,
      moved: false,
    };
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (!dragRef.current.moved && Math.hypot(dx, dy) < 4) return;
    dragRef.current.moved = true;
    setIsDragging(true);
    setDragOffset({
      x: Math.max(-180, Math.min(180, dragRef.current.origX + dx)),
      y: Math.max(-190, Math.min(24, dragRef.current.origY + dy)),
    });
  };

  const handleOverlayPointerUp = () => {
    if (dragRef.current?.moved) {
      dragMovedRecentlyRef.current = true;
      window.setTimeout(() => {
        dragMovedRecentlyRef.current = false;
      }, 80);
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleGermanTextClick = (e: React.MouseEvent) => {
    if (dragMovedRecentlyRef.current) return;
    e.stopPropagation();
    setVideoPlaying((prev) => !prev);
  };

  const handleRewind3s = () => {
    setVideoSeconds((prev) => Math.max(0, prev - 3));
  };

  const handleCopyTranscript = async () => {
    if (transcript.length === 0) return;
    const formatted = transcript
      .map((s) => `[${s.time}] DE: ${s.de}\n           EN: ${s.en} (${s.latency_ms} ms)`)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleCopyCodeFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedFileId(activeFile.id);
      window.setTimeout(() => setCopiedFileId(null), 1500);
    } catch {
      // ignore
    }
  };

  const finalizedVisible = showLast3 ? transcript.slice(-3) : transcript.slice(-1);
  const enSize = Math.max(12, Math.round(fontSize * 0.74));

  const statusDotClass =
    statusState === "listening"
      ? "bg-emerald-500"
      : statusState === "transcribing"
        ? "bg-amber-500"
        : statusState === "offline"
          ? "bg-red-500"
          : "bg-slate-500";

  return (
    <div className="space-y-8">
      {/* Header Strip */}
      <section className="pb-6 border-b border-white/8 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8b9bb4]">
            <span>Phase 3 Upgraded</span>
            <span aria-hidden="true">·</span>
            <span>Parakeet TDT v3 / Whisper Q4 / FP16</span>
            <span aria-hidden="true">·</span>
            <span>Opus-MT / Qwen 3B 4-bit</span>
            <span aria-hidden="true">·</span>
            <span>RMS Silence Gate</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F6FA] [text-wrap:balance]">
            Chrome Extension &amp; Multi-Engine Subtitle Overlay
          </h1>
          <p className="text-sm text-[#A3B1C6] leading-relaxed">
            Switch local STT and translation engines live, test the glossary prompt and{" "}
            <span className="font-mono-tabular text-xs text-blue-300">STT · MT · Queue</span>{" "}
            telemetry breakdown, pause playback to see the auto-fade &amp; RMS silence gate, or
            download the ready-to-load unpacked extension ZIP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setServerOffline((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              serverOffline
                ? "border-red-500/45 bg-red-500/15 text-red-200"
                : "border-white/12 bg-[#11151C] text-[#A3B1C6] hover:text-white"
            }`}
          >
            <WifiOff className="w-3.5 h-3.5" />
            {serverOffline ? "Restore Local Server" : "Simulate Server Offline"}
          </button>
          <button
            type="button"
            onClick={onDownloadExtensionZip}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap"
          >
            <FolderArchive className="w-4 h-4" />
            Download Unpacked Extension ZIP
          </button>
        </div>
      </section>

      {/* Phase 3 Live Engine, Glossary & Telemetry Bar */}
      <section className="rounded-xl border border-white/8 bg-[#11151C] p-4 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
        <div className="space-y-1.5">
          <label className="block text-xs text-[#8b9bb4]" htmlFor="studioSttSelect">
            German STT Engine
          </label>
          <select
            id="studioSttSelect"
            value={sttEngine}
            onChange={(e) => setSttEngine(e.target.value as SttEngineOption)}
            className="w-full rounded-lg bg-[#0A0C10] border border-white/14 px-3 py-2 text-xs text-[#F4F6FA] focus:outline-none focus:border-blue-500"
          >
            <option value="parakeet">Parakeet TDT v3 (~100 ms)</option>
            <option value="whisper-q4">Whisper Turbo Q4 (~205 ms)</option>
            <option value="whisper-fp16">Whisper Turbo FP16 (~438 ms)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs text-[#8b9bb4]" htmlFor="studioMtSelect">
            DE → EN Translator
          </label>
          <select
            id="studioMtSelect"
            value={mtEngine}
            onChange={(e) => setMtEngine(e.target.value as MtEngineOption)}
            className="w-full rounded-lg bg-[#0A0C10] border border-white/14 px-3 py-2 text-xs text-[#F4F6FA] focus:outline-none focus:border-blue-500"
          >
            <option value="opus">Opus-MT (~28 ms · Fast)</option>
            <option value="mlx-llm">Qwen 2.5 3B 4-bit (~145 ms · Idiomatic)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs text-[#8b9bb4]" htmlFor="studioGlossaryInput">
            Topic / Glossary Hint
          </label>
          <input
            id="studioGlossaryInput"
            type="text"
            value={glossary}
            onChange={(e) => setGlossary(e.target.value)}
            placeholder="e.g. Noradrenalin, Elvanse, Kurzgesagt"
            className="w-full rounded-lg bg-[#0A0C10] border border-white/14 px-3 py-2 text-xs text-[#F4F6FA] placeholder:text-[#6E7C91] focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="rounded-lg bg-[#0A0C10] border border-white/8 px-3.5 py-2 space-y-0.5">
          <div className="flex items-center justify-between text-[11px] text-[#6E7C91]">
            <span>Latest Breakdown</span>
            <span className="font-mono-tabular text-blue-300 font-medium">
              {lastMetrics.latency_ms} ms
            </span>
          </div>
          <div className="font-mono-tabular text-xs text-[#CBD5E1] flex items-center justify-between gap-2">
            <span>STT {lastMetrics.stt_ms}ms</span>
            <span className="text-white/15">·</span>
            <span>MT {lastMetrics.mt_ms}ms</span>
            <span className="text-white/15">·</span>
            <span>Q {lastMetrics.queue_ms}ms</span>
          </div>
        </div>
      </section>

      {/* Interactive Extension Sandbox: Player Overlay + Side Panel */}
      <section
        className={`grid grid-cols-1 gap-6 items-stretch ${
          sidePanelOpen && !simulatedFullscreen
            ? "xl:grid-cols-[1fr_320px]"
            : "grid-cols-1"
        }`}
      >
        {/* Left: Simulated Anime Video Tab + Draggable In-Page Overlay */}
        <div
          ref={stageContainerRef}
          className={`rounded-xl border border-white/10 bg-[#0D1017] overflow-hidden flex flex-col ${
            simulatedFullscreen ? "fixed inset-4 z-50 shadow-2xl" : ""
          }`}
        >
          <div className="px-4 py-3 border-b border-white/8 bg-[#11151C] flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 text-xs text-[#A3B1C6] min-w-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="font-medium text-slate-200 truncate">{statusDetail}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCapturing((c) => !c);
                  setOverlayHidden(false);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  capturing
                    ? "bg-red-500/15 text-red-300 border border-red-500/35 hover:bg-red-500/25"
                    : "bg-[#3B82F6] text-white hover:bg-[#2563EB]"
                }`}
              >
                {capturing ? "Stop Subtitles" : "Start Subtitles"}
              </button>

              {!simulatedFullscreen && (
                <button
                  type="button"
                  onClick={() => setSidePanelOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/12 bg-[#0A0C10]/70 text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  {sidePanelOpen ? "Hide Side Panel" : "Open Side Panel"}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSimulatedFullscreen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/12 bg-[#0A0C10]/70 text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap"
              >
                {simulatedFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    Exit Fullscreen
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    Test Fullscreen Mount
                  </>
                )}
              </button>
            </div>
          </div>

          <div
            className="relative flex-1 min-h-[410px] flex flex-col justify-between overflow-hidden select-none"
            style={{
              background:
                "radial-gradient(ellipse at 70% 25%, rgba(30, 58, 138, 0.28), rgba(10, 12, 18, 0.96) 65%), linear-gradient(180deg, #0b101b 0%, #07090e 100%)",
            }}
          >
            <div className="p-5 flex items-center justify-between text-xs text-[#6E7C91]">
              <span>
                Energy-Valley Cuts (6.0s cap) · Priority Queue · Zero Overlap Tail
              </span>
              <span className="font-mono-tabular">
                {videoPlaying ? "Playing" : "Paused"} · {formatVideoTime(videoSeconds)} / 02:00
              </span>
            </div>

            <div className="flex-1 flex flex-col items-center justify-center px-6 pb-28 text-center pointer-events-none">
              <div className="text-xs text-[#6E7C91] mb-2">
                Grab top grip to drag · Click German text to Play/Pause · Pause to test Auto-Fade
              </div>
              <div className="font-mono-tabular text-sm text-[#94A3B8]">
                {videoPlaying
                  ? `${STT_LATENCY_PROFILES[sttEngine].label} + ${MT_LATENCY_PROFILES[mtEngine].label}`
                  : "Worklet RMS Silence Gate sleeping (0 bytes/s)"}
              </div>
            </div>

            {/* Frosted In-Page Draggable Subtitle Overlay */}
            {capturing && !overlayHidden && (
              <div
                onMouseEnter={() => setOverlayHovered(true)}
                onMouseLeave={() => setOverlayHovered(false)}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                style={{
                  transform: `translate(calc(-50% + ${dragOffset.x}px), ${dragOffset.y}px)`,
                  backdropFilter: "blur(14px)",
                  WebkitBackdropFilter: "blur(14px)",
                }}
                className={`group absolute left-1/2 bottom-12 w-[min(680px,calc(100%-32px))] rounded-2xl bg-[#0a0c10]/78 border px-5 pt-2 pb-3.5 shadow-2xl transition-[opacity,border-color] duration-300 ${
                  idleFaded ? "opacity-20 hover:opacity-100" : "opacity-100"
                } ${
                  isDragging
                    ? "cursor-grabbing border-blue-400/50"
                    : "cursor-grab border-white/12 hover:border-white/22"
                }`}
              >
                {/* Compact Centered Top Drag Grip */}
                <div className="flex justify-center pb-2">
                  <div className="w-10 group-hover:w-12 h-1 rounded-full bg-white/20 group-hover:bg-blue-300/55 transition-all" />
                </div>

                {/* Hover Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2.5 border-b border-white/8 opacity-80 group-hover:opacity-100 transition-opacity">
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
                    <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass}`} />
                    <span>
                      {statusState === "offline"
                        ? "Server Offline"
                        : statusState === "transcribing"
                          ? "Live Draft"
                          : "Listening"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setFontSize((s) => Math.max(14, s - 2))}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded border border-white/12 bg-white/[0.06] text-slate-200 hover:bg-white/15"
                    >
                      A−
                    </button>
                    <button
                      type="button"
                      onClick={() => setFontSize((s) => Math.min(40, s + 2))}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded border border-white/12 bg-white/[0.06] text-slate-200 hover:bg-white/15"
                    >
                      A+
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowLast3((v) => !v)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors ${
                        showLast3
                          ? "border-blue-400/55 bg-blue-500/25 text-blue-200"
                          : "border-white/12 bg-white/[0.06] text-slate-300 hover:bg-white/15"
                      }`}
                    >
                      Last 3
                    </button>
                    <button
                      type="button"
                      onClick={() => setBlurEnglish((v) => !v)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors ${
                        blurEnglish
                          ? "border-blue-400/55 bg-blue-500/25 text-blue-200"
                          : "border-white/12 bg-white/[0.06] text-slate-300 hover:bg-white/15"
                      }`}
                    >
                      Blur EN
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoFade((v) => !v)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors ${
                        autoFade
                          ? "border-blue-400/55 bg-blue-500/25 text-blue-200"
                          : "border-white/12 bg-white/[0.06] text-slate-300 hover:bg-white/15"
                      }`}
                    >
                      Auto-Fade
                    </button>
                    <button
                      type="button"
                      onClick={handleRewind3s}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded border border-white/12 bg-white/[0.06] text-slate-200 hover:bg-white/15"
                    >
                      -3s
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoPlaying((p) => !p)}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded border border-white/12 bg-white/[0.06] text-slate-200 hover:bg-white/15"
                    >
                      {videoPlaying ? "Pause" : "Play"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverlayHidden(true)}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded border border-white/12 bg-white/[0.06] text-slate-300 hover:bg-white/15"
                    >
                      Hide
                    </button>
                  </div>
                </div>

                <div className="text-center space-y-2.5">
                  {finalizedVisible.map((line, idx) => {
                    const isLatest = idx === finalizedVisible.length - 1;
                    return (
                      <div key={line.id} className={isLatest ? "opacity-100" : "opacity-45"}>
                        <p
                          onClick={handleGermanTextClick}
                          title="Click German text to Play/Pause video"
                          className="font-display font-semibold text-[#F8FAFC] leading-snug tracking-[0.01em] cursor-pointer hover:text-white"
                          style={{
                            fontSize: `${isLatest ? fontSize : Math.max(13, fontSize - 5)}px`,
                          }}
                        >
                          {line.de}
                        </p>
                        <p
                          title={blurEnglish ? "Hover to reveal English" : undefined}
                          className={`mt-1 text-[#B6C3D6] leading-snug transition-[filter,opacity] duration-150 ${
                            blurEnglish
                              ? "blur-[7px] opacity-60 hover:blur-none hover:opacity-100 cursor-pointer"
                              : ""
                          }`}
                          style={{
                            fontSize: `${isLatest ? enSize : Math.max(11, enSize - 3)}px`,
                          }}
                        >
                          {line.en}
                        </p>
                      </div>
                    );
                  })}

                  {draft && (
                    <div
                      className={
                        finalizedVisible.length > 0
                          ? "pt-2 border-t border-blue-400/20 space-y-0.5"
                          : "space-y-0.5"
                      }
                    >
                      <p
                        onClick={handleGermanTextClick}
                        className="font-display font-medium text-[#93C5FD] leading-snug cursor-pointer"
                        style={{ fontSize: `${Math.max(14, fontSize - 2)}px` }}
                      >
                        {draft.de}
                      </p>
                      <p
                        className={`text-[#7DD3FC]/90 leading-snug transition-[filter,opacity] duration-150 ${
                          blurEnglish
                            ? "blur-[7px] opacity-55 hover:blur-none hover:opacity-95"
                            : ""
                        }`}
                        style={{ fontSize: `${Math.max(12, enSize - 1)}px` }}
                      >
                        {draft.en}
                      </p>
                    </div>
                  )}

                  {serverOffline && (
                    <p className="text-xs text-red-300 pt-1">
                      Server Offline — run <code className="font-mono-tabular">python server.py</code>{" "}
                      (auto-retrying every 2s)
                    </p>
                  )}
                </div>
              </div>
            )}

            {capturing && overlayHidden && (
              <button
                type="button"
                onClick={() => setOverlayHidden(false)}
                className="absolute right-4 bottom-12 px-3 py-1.5 rounded-lg border border-white/15 bg-[#0a0c10]/85 text-xs font-semibold text-slate-200 hover:border-blue-400/50"
              >
                Show Subtitles
              </button>
            )}

            <div className="px-4 py-2.5 bg-black/50 border-t border-white/8 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setVideoPlaying((p) => !p)}
                aria-label={videoPlaying ? "Pause video" : "Play video"}
                className="p-1.5 rounded-md text-slate-200 hover:bg-white/10 transition-colors"
              >
                {videoPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleRewind3s}
                aria-label="Rewind 3 seconds"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-slate-300 hover:bg-white/10 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                -3s
              </button>
              <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#3B82F6] transition-[width] duration-300"
                  style={{ width: `${Math.min(100, (videoSeconds / 120) * 100)}%` }}
                />
              </div>
              <span className="font-mono-tabular text-xs text-[#8b9bb4]">
                {formatVideoTime(videoSeconds)}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Simulated Chrome Side Panel Transcript */}
        {sidePanelOpen && !simulatedFullscreen && (
          <aside className="rounded-xl border border-white/8 bg-[#11151C] flex flex-col overflow-hidden max-h-[490px]">
            <div className="px-4 py-3.5 border-b border-white/8 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-[#F4F6FA]">
                  Side Panel Transcript
                </h2>
                <span className="font-mono-tabular text-xs text-[#6E7C91]">
                  {transcript.length} {transcript.length === 1 ? "line" : "lines"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={transcript.length === 0}
                  onClick={handleCopyTranscript}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#CBD5E1] hover:text-white hover:border-white/20 disabled:opacity-40"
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
                  disabled={transcript.length === 0}
                  onClick={() => setTranscript([])}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-red-300 hover:border-red-500/30 disabled:opacity-40"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
              {transcript.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-[#6E7C91]">
                  Finalized lines append here with STT + MT timing breakdown. Live blue drafts stay
                  out of the log.
                </div>
              ) : (
                transcript.map((item) => (
                  <div key={item.id} className="px-4 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] text-[#6E7C91]">
                      <span>{item.time}</span>
                      <span className="text-blue-300">
                        {item.latency_ms} ms ({item.stt_ms}+{item.mt_ms})
                      </span>
                    </div>
                    <p className="font-display text-xs font-semibold text-[#F4F6FA] leading-snug">
                      {item.de}
                    </p>
                    <p className="text-xs text-[#A3B1C6] leading-snug">{item.en}</p>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </section>

      {/* Load Unpacked 3-Step Guide */}
      <section className="rounded-xl border border-white/8 bg-[#11151C] p-6">
        <h2 className="font-display text-sm font-semibold text-[#F4F6FA] mb-3">
          Load Unpacked in Google Chrome / Brave
        </h2>
        <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-[#A3B1C6] leading-relaxed list-decimal list-inside">
          <li className="rounded-lg bg-[#0A0C10] border border-white/[0.06] p-3.5">
            Click <strong className="text-[#F4F6FA]">Download Unpacked Extension ZIP</strong> and
            unzip <code className="font-mono-tabular text-slate-200">untertitel-chrome-extension</code>{" "}
            on your Mac.
          </li>
          <li className="rounded-lg bg-[#0A0C10] border border-white/[0.06] p-3.5">
            Open <code className="font-mono-tabular text-slate-200">chrome://extensions</code>,
            enable <strong className="text-[#F4F6FA]">Developer mode</strong>, click{" "}
            <strong className="text-[#F4F6FA]">Load unpacked</strong>, and select the extracted folder.
          </li>
          <li className="rounded-lg bg-[#0A0C10] border border-white/[0.06] p-3.5">
            Run <code className="font-mono-tabular text-slate-200">pip install -r requirements.txt</code>{" "}
            &amp; <code className="font-mono-tabular text-slate-200">python server.py</code>, pick
            your engine in the popup, and click <strong className="text-[#F4F6FA]">Start Subtitles</strong>.
          </li>
        </ol>
      </section>

      {/* Complete Unpacked Chrome Extension File Inspector */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F4F6FA]">
            Unpacked Extension Source Files (chrome-extension/)
          </h2>
          <span className="text-xs text-[#6E7C91]">
            11 MV3 source files · 3 generated PNG icons (16, 48, 128px) included in ZIP
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-6 items-start">
          <aside className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden max-h-[620px] overflow-y-auto">
            <nav className="divide-y divide-white/[0.05]" aria-label="Chrome extension files">
              {CHROME_EXTENSION_FILES.map((file) => {
                const selected = file.id === activeFile.id;
                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedFileId(file.id)}
                    className={`w-full text-left px-4 py-3 transition-colors flex flex-col gap-1 ${
                      selected
                        ? "bg-blue-500/12 text-white"
                        : "text-[#CBD5E1] hover:bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-mono-tabular text-xs font-medium truncate">
                        <FileCode2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            selected ? "text-blue-400" : "text-[#6E7C91]"
                          }`}
                        />
                        {file.path}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#6E7C91] shrink-0">
                        {formatBytes(file.bytes)}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#6E7C91] line-clamp-2 leading-relaxed">
                      {file.role}
                    </span>
                  </button>
                );
              })}
            </nav>
          </aside>

          <div className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden min-w-0">
            <div className="px-5 py-3.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="font-mono-tabular text-sm font-medium text-[#F4F6FA]">
                  chrome-extension/{activeFile.path}
                </span>
                <span className="text-xs text-[#6E7C91]" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-[#8b9bb4]">{activeFile.language}</span>
                <span className="text-xs text-[#6E7C91]" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono-tabular text-xs text-[#6E7C91]">
                  {activeFile.lines} lines
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyCodeFile}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 transition-colors whitespace-nowrap"
                >
                  {copiedFileId === activeFile.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy File
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => downloadTextFile(activeFile.downloadName, activeFile.content)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[560px] overflow-y-auto bg-[#0C0F14]">
              <pre className="p-5 text-xs leading-relaxed font-mono-tabular text-[#D8E1EE]">
                <code>{activeFile.content}</code>
              </pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
