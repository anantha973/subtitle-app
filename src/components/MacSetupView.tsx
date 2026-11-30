import React, { useState } from "react";
import { Check, Copy, Download, Terminal } from "lucide-react";

interface MacSetupViewProps {
  onDownloadZip: () => void;
}

interface CommandBlock {
  id: string;
  step: string;
  title: string;
  description: string;
  command: string;
}

const SETUP_STEPS: CommandBlock[] = [
  {
    id: "venv",
    step: "01",
    title: "Unzip project and create Python 3.13 virtual environment",
    description:
      "Extract untertitel-studio-local-mac.zip, open Terminal inside that folder, and isolate all packages using python3 -m venv venv.",
    command: `cd untertitel-studio\npython3 -m venv venv\nsource venv/bin/activate`,
  },
  {
    id: "deps",
    step: "02",
    title: "Install Apple Silicon arm64 dependencies",
    description:
      "Installs FastAPI, Uvicorn, Silero VAD (ONNX + PyTorch fallback), parakeet-mlx, mlx-whisper, mlx-lm, Transformers, SentencePiece, and Sacremoses without webrtcvad or argostranslate.",
    command: `pip install --upgrade pip\npip install -r requirements.txt`,
  },
  {
    id: "run",
    step: "03",
    title: "Start the local inference server on port 8765",
    description:
      "Preloads Silero VAD, Parakeet-TDT-v3 (or Whisper Q4 fallback), and hardened Helsinki-NLP/opus-mt-de-en. Alternate STT models and Qwen 2.5 3B 4-bit load lazily when switched from the extension popup.",
    command: `python server.py`,
  },
];

const PIPELINE_SPECS = [
  {
    stage: "Browser AudioWorklet",
    component: "RMS Silence Gate + 16k PCM",
    spec: "48 kHz stereo → 16 kHz mono Int16 PCM · 512-sample chunks · 352 ms hang-time RMS gate pauses idle streaming",
  },
  {
    stage: "VAD & Energy-Valley Cut",
    component: "Silero VAD + PriorityQueue",
    spec: "0.50 threshold · 224 ms pre-roll · 192 ms micro-pause (>=2.8s) · 6.0 s cap w/ 384 ms RMS valley cut · zero overlap tail · finals preempt drafts",
  },
  {
    stage: "German Speech-to-Text",
    component: "Parakeet v3 / Whisper Q4 / FP16",
    spec: "Live-switchable via popup · Parakeet-TDT-0.6B-v3 (~100 ms, no 30s padding) · Whisper Turbo Q4/FP16 with live glossary initial_prompt",
  },
  {
    stage: "DE → EN Translation",
    component: "Opus-MT / Qwen 2.5 3B 4-bit",
    spec: "Hardened Opus-MT (~30 ms, fragment & prefix guards) default · optional lazy-loaded mlx-lm Qwen2.5-3B-4bit for idiomatic finalized subtitles",
  },
  {
    stage: "Session Telemetry",
    component: "JSONL Per-Session Logs",
    spec: "logs/session_YYYYMMDD_HHMMSS.jsonl capturing stream_ms, audio_duration_ms, queue_ms, stt_ms, mt_ms, hallucinations & skipped drafts",
  },
];

export const MacSetupView: React.FC<MacSetupViewProps> = ({ onDownloadZip }) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-8">
      <div className="pb-6 border-b border-white/8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-[#8b9bb4]">
            <span>macOS Apple Silicon (M1–M5)</span>
            <span aria-hidden="true">·</span>
            <span>16 GB Unified Memory</span>
            <span aria-hidden="true">·</span>
            <span>Python 3.13</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F6FA]">
            Local Mac Setup & Architecture
          </h1>
          <p className="text-sm text-[#A3B1C6] max-w-2xl">
            Run everything natively on your Mac with zero cloud costs. Total runtime footprint stays
            around 2.4 GB of unified memory once models are preloaded.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          Download Mac Bundle
        </button>
      </div>

      {/* 3-Step Terminal Instructions */}
      <section className="space-y-4">
        <h2 className="font-display text-base font-semibold text-[#F4F6FA]">
          Terminal Setup Commands
        </h2>
        <div className="grid grid-cols-1 gap-4">
          {SETUP_STEPS.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-white/8 bg-[#11151C] p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="font-display text-sm font-semibold text-[#F4F6FA]">
                    <span className="font-mono-tabular text-[#6E7C91] mr-2">{item.step}.</span>
                    {item.title}
                  </h3>
                  <p className="text-xs text-[#A3B1C6] leading-relaxed">{item.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(item.id, item.command)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedKey === item.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <div className="rounded-lg bg-[#0A0C10] border border-white/[0.06] px-4 py-3 flex items-start gap-3 overflow-x-auto">
                <Terminal className="w-4 h-4 text-[#6E7C91] mt-0.5 shrink-0" />
                <pre className="font-mono-tabular text-xs text-slate-200 leading-relaxed">
                  <code>{item.command}</code>
                </pre>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Pipeline Specification Table */}
      <section className="space-y-4">
        <h2 className="font-display text-base font-semibold text-[#F4F6FA]">
          Local Inference Architecture
        </h2>
        <div className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/8 text-xs text-[#6E7C91]">
                  <th className="py-3 px-5 font-medium">Stage</th>
                  <th className="py-3 px-5 font-medium">Engine</th>
                  <th className="py-3 px-5 font-medium">Configuration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {PIPELINE_SPECS.map((row) => (
                  <tr key={row.stage} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3.5 px-5 font-medium text-[#F4F6FA] whitespace-nowrap">
                      {row.stage}
                    </td>
                    <td className="py-3.5 px-5 font-mono-tabular text-xs text-blue-300 whitespace-nowrap">
                      {row.component}
                    </td>
                    <td className="py-3.5 px-5 text-xs text-[#A3B1C6] leading-relaxed">
                      {row.spec}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Chrome Capture Checklist */}
      <section className="rounded-xl border border-white/8 bg-[#11151C] p-6 space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#F4F6FA]">
          Chrome Tab Audio & Document Picture-in-Picture Checklist
        </h2>
        <ol className="space-y-2 text-sm text-[#A3B1C6] list-decimal list-inside leading-relaxed">
          <li>
            Once the terminal prints <code className="font-mono-tabular text-xs text-slate-200">All models ready</code>,
            open any German YouTube or anime tab with the Chrome extension (or open <code className="font-mono-tabular text-xs text-slate-200">http://localhost:8765</code> for the standalone console).
          </li>
          <li>
            In the extension popup, choose your STT engine (<strong className="text-[#F4F6FA] font-medium">Parakeet TDT v3</strong>, <strong className="text-[#F4F6FA] font-medium">Whisper Turbo Q4</strong>, or <strong className="text-[#F4F6FA] font-medium">Whisper FP16</strong>), optional <strong className="text-[#F4F6FA] font-medium">Qwen 2.5 3B 4-bit</strong> translator, and topic/glossary hint, then click <strong className="text-[#F4F6FA] font-medium">Start Subtitles</strong>.
          </li>
          <li>
            Every session automatically writes structured latency and hallucination telemetry to <code className="font-mono-tabular text-xs text-slate-200">logs/session_YYYYMMDD_HHMMSS.jsonl</code>.
          </li>
        </ol>
      </section>
    </div>
  );
};
