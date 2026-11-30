import requirementsRaw from "../../requirements.txt?raw";
import serverPyRaw from "../../server.py?raw";
import staticIndexHtmlRaw from "../../static/index.html?raw";
import readmeRaw from "../../README.md?raw";

export interface LocalProjectFile {
  id: string;
  path: string;
  downloadName: string;
  language: string;
  role: string;
  content: string;
  lines: number;
  bytes: number;
}

function makeFile(
  id: string,
  path: string,
  downloadName: string,
  language: string,
  role: string,
  content: string
): LocalProjectFile {
  const normalized = content.replace(/\r\n/g, "\n");
  return {
    id,
    path,
    downloadName,
    language,
    role,
    content: normalized,
    lines: normalized.split("\n").length,
    bytes: new TextEncoder().encode(normalized).length,
  };
}

export const LOCAL_PROJECT_FILES: LocalProjectFile[] = [
  makeFile(
    "server",
    "server.py",
    "server.py",
    "Python 3.13",
    "FastAPI + Uvicorn backend with Silero VAD energy-valley cuts, PriorityQueue, Parakeet-TDT-v3 / Whisper Q4 / FP16, hardened Opus-MT / Qwen 3B 4-bit, glossary prompt & JSONL telemetry",
    serverPyRaw
  ),
  makeFile(
    "static-index",
    "static/index.html",
    "index.html",
    "HTML / JS",
    "Standalone Cinema Obsidian test UI with inline Blob AudioWorklet (16 kHz Int16) and Chrome Document PiP overlay",
    staticIndexHtmlRaw
  ),
  makeFile(
    "requirements",
    "requirements.txt",
    "requirements.txt",
    "Pip Manifest",
    "Python 3.13 Apple Silicon arm64 dependencies including parakeet-mlx, mlx-whisper & mlx-lm (excludes webrtcvad & argostranslate)",
    requirementsRaw
  ),
  makeFile(
    "readme",
    "README.md",
    "README.md",
    "Markdown",
    "Phase 3 python3 -m venv venv setup, live engine switching guide, and JSONL telemetry overview",
    readmeRaw
  ),
];

export interface DemoUtterance {
  de: string;
  en: string;
  latency_ms: number;
  vadDurationMs: number;
}

export const DEMO_DIALOGUE_SCRIPT: DemoUtterance[] = [
  {
    de: "Hörst du das auch? Der Wind dreht sich über dem alten Bahnhof.",
    en: "Do you hear that too? The wind is shifting over the old train station.",
    latency_ms: 238,
    vadDurationMs: 2600,
  },
  {
    de: "Wir haben höchstens zehn Minuten, bevor der letzte Zug nach Norden abfährt.",
    en: "We have ten minutes at most before the last train heading north departs.",
    latency_ms: 264,
    vadDurationMs: 3100,
  },
  {
    de: "Wenn wir die versiegelte Nachricht rechtzeitig übergeben,",
    en: "If we hand over the sealed message in time,",
    latency_ms: 212,
    vadDurationMs: 2200,
  },
  {
    de: "dann weiß endlich die ganze Stadt, was damals wirklich geschehen ist.",
    en: "then the whole city will finally know what really happened back then.",
    latency_ms: 289,
    vadDurationMs: 2900,
  },
  {
    de: "Bleib dicht hinter mir und sag kein Wort, falls uns jemand im Korridor begegnet.",
    en: "Stay close behind me and don't say a word if anyone runs into us in the corridor.",
    latency_ms: 315,
    vadDurationMs: 3400,
  },
  {
    de: "Verstanden. Ich habe die Aufzeichnungen sicher in meiner Jackentasche.",
    en: "Understood. I have the records safely inside my jacket pocket.",
    latency_ms: 247,
    vadDurationMs: 2700,
  },
  {
    de: "Gut — sobald das Signal auf Grün springt, laufen wir direkt zum Gleis vier.",
    en: "Good — as soon as the signal turns green, we run straight to platform four.",
    latency_ms: 276,
    vadDurationMs: 3000,
  },
];
