import manifestRaw from "../../chrome-extension/manifest.json?raw";
import backgroundRaw from "../../chrome-extension/background.js?raw";
import offscreenHtmlRaw from "../../chrome-extension/offscreen.html?raw";
import offscreenJsRaw from "../../chrome-extension/offscreen.js?raw";
import workletJsRaw from "../../chrome-extension/worklet.js?raw";
import popupHtmlRaw from "../../chrome-extension/popup.html?raw";
import popupJsRaw from "../../chrome-extension/popup.js?raw";
import contentJsRaw from "../../chrome-extension/content.js?raw";
import contentCssRaw from "../../chrome-extension/content.css?raw";
import sidepanelHtmlRaw from "../../chrome-extension/sidepanel.html?raw";
import sidepanelJsRaw from "../../chrome-extension/sidepanel.js?raw";
import iconSvgRaw from "../../chrome-extension/icons/icon.svg?raw";

import icon16DataUri from "../../chrome-extension/icons/icon16.png?inline";
import icon48DataUri from "../../chrome-extension/icons/icon48.png?inline";
import icon128DataUri from "../../chrome-extension/icons/icon128.png?inline";

import { buildZipBlob, dataUriToBytes, triggerBlobDownload, ZipEntry } from "../utils/zipBuilder";

export interface ExtensionTextFile {
  id: string;
  path: string;
  downloadName: string;
  language: string;
  role: string;
  content: string;
  lines: number;
  bytes: number;
}

function makeExtFile(
  id: string,
  path: string,
  downloadName: string,
  language: string,
  role: string,
  content: string
): ExtensionTextFile {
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

export const CHROME_EXTENSION_FILES: ExtensionTextFile[] = [
  makeExtFile(
    "manifest",
    "manifest.json",
    "manifest.json",
    "MV3 JSON",
    "Permissions (tabCapture, offscreen, activeTab, scripting, sidePanel, storage), localhost host_permissions, action, service worker & side panel",
    manifestRaw
  ),
  makeExtFile(
    "background",
    "background.js",
    "background.js",
    "Service Worker",
    "Coordinates tabCapture, Offscreen Document, persisted STT/MT/glossary config, live STT/MT/Queue metrics, all-frame injection & fullscreen lock",
    backgroundRaw
  ),
  makeExtFile(
    "offscreen-html",
    "offscreen.html",
    "offscreen.html",
    "HTML",
    "Zero-inline-script Offscreen Document host page for USER_MEDIA tab audio processing",
    offscreenHtmlRaw
  ),
  makeExtFile(
    "offscreen-js",
    "offscreen.js",
    "offscreen.js",
    "JavaScript",
    "Captures tab audio to speakers + worklet.js, sends live JSON config frames on connect/update, streams PCM & auto-reconnects every 2s",
    offscreenJsRaw
  ),
  makeExtFile(
    "worklet-js",
    "worklet.js",
    "worklet.js",
    "AudioWorklet",
    "Fractional linear-interpolation 16 kHz Int16 downsampler with 352 ms hang-time client-side RMS silence gate",
    workletJsRaw
  ),
  makeExtFile(
    "content-js",
    "content.js",
    "content.js",
    "Content Script",
    "Draggable frosted overlay with top drag grip, toggleable 7s auto-fade, fullscreen iframe handoff, persisted prefs, -3s rewind & click-DE Play/Pause",
    contentJsRaw
  ),
  makeExtFile(
    "content-css",
    "content.css",
    "content.css",
    "CSS",
    "Isolated Cinema Obsidian blur(14px) overlay styling with drag grip, smooth idle auto-fade, soft blue draft tint & hover-reveal English blur",
    contentCssRaw
  ),
  makeExtFile(
    "popup-html",
    "popup.html",
    "popup.html",
    "HTML / CSS",
    "Zero-CDN dark popup UI with STT/MT engine selectors, Topic/Glossary hint input, and live STT · MT · Queue latency readout",
    popupHtmlRaw
  ),
  makeExtFile(
    "popup-js",
    "popup.js",
    "popup.js",
    "JavaScript",
    "Probes 127.0.0.1:8765, persists engine/glossary settings, renders live timing breakdowns & opens Side Panel synchronously",
    popupJsRaw
  ),
  makeExtFile(
    "sidepanel-html",
    "sidepanel.html",
    "sidepanel.html",
    "HTML / CSS",
    "Dark Cinema Obsidian Chrome Side Panel layout for the finalized running transcript",
    sidepanelHtmlRaw
  ),
  makeExtFile(
    "sidepanel-js",
    "sidepanel.js",
    "sidepanel.js",
    "JavaScript",
    "Appends finalized subtitle entries with timestamps and STT + MT latency breakdown badges (ignoring drafts), plus Copy & Clear",
    sidepanelJsRaw
  ),
  makeExtFile(
    "icon-svg",
    "icons/icon.svg",
    "icon.svg",
    "SVG",
    "Vector source for the generated 16/48/128 PNG toolbar icons included in the unpacked bundle",
    iconSvgRaw
  ),
];

export function downloadChromeExtensionZip(): void {
  const entries: ZipEntry[] = [
    ...CHROME_EXTENSION_FILES.map((file) => ({
      path: `untertitel-chrome-extension/${file.path}`,
      content: file.content,
    })),
    {
      path: "untertitel-chrome-extension/icons/icon16.png",
      content: dataUriToBytes(icon16DataUri),
    },
    {
      path: "untertitel-chrome-extension/icons/icon48.png",
      content: dataUriToBytes(icon48DataUri),
    },
    {
      path: "untertitel-chrome-extension/icons/icon128.png",
      content: dataUriToBytes(icon128DataUri),
    },
  ];

  const blob = buildZipBlob(entries);
  triggerBlobDownload(blob, "untertitel-studio-chrome-extension.zip");
}

export interface ExtensionDemoCue {
  id: number;
  draftSteps: Array<{ de: string; en: string; latency_ms: number }>;
  final: { de: string; en: string; latency_ms: number };
}

export const EXTENSION_DEMO_CUES: ExtensionDemoCue[] = [
  {
    id: 101,
    draftSteps: [
      { de: "Warte kurz...", en: "Wait a second...", latency_ms: 142 },
      {
        de: "Warte kurz, das Licht am Horizont...",
        en: "Wait a second, the light on the horizon...",
        latency_ms: 178,
      },
    ],
    final: {
      de: "Warte kurz, das Licht am Horizont bewegt sich auf den Turm zu.",
      en: "Wait a second, the light on the horizon is moving toward the tower.",
      latency_ms: 244,
    },
  },
  {
    id: 102,
    draftSteps: [
      { de: "Das kann unmöglich...", en: "That can't possibly...", latency_ms: 135 },
      {
        de: "Das kann unmöglich ein gewöhnliches Signal...",
        en: "That can't possibly be an ordinary signal...",
        latency_ms: 184,
      },
    ],
    final: {
      de: "Das kann unmöglich ein gewöhnliches Signal aus dem Hafen sein.",
      en: "That can't possibly be an ordinary signal from the harbor.",
      latency_ms: 231,
    },
  },
  {
    id: 103,
    draftSteps: [
      { de: "Schalt den Motor aus...", en: "Cut the engine...", latency_ms: 129 },
      {
        de: "Schalt den Motor aus und bleib im Schatten...",
        en: "Cut the engine and stay in the shadows...",
        latency_ms: 190,
      },
    ],
    final: {
      de: "Schalt den Motor aus und bleib im Schatten, bis die Patrouille vorbei ist.",
      en: "Cut the engine and stay in the shadows until the patrol passes by.",
      latency_ms: 268,
    },
  },
  {
    id: 104,
    draftSteps: [
      { de: "Wenn wir die Brücke...", en: "If we cross the bridge...", latency_ms: 148 },
    ],
    final: {
      de: "Wenn wir die Brücke vor Mitternacht erreichen, haben wir noch eine Chance.",
      en: "If we reach the bridge before midnight, we still have a chance.",
      latency_ms: 252,
    },
  },
];
