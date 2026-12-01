/**
 * MV3 Background Service Worker (Phase 3)
 * Coordinates tabCapture stream IDs, Offscreen Document lifecycle,
 * persisted engine/translator/glossary configuration, live STT/MT/Queue
 * telemetry, all-frame overlay injection, fullscreen arbitration, and side panel sync.
 */

const OFFSCREEN_URL = "offscreen.html";
const CONFIG_STORAGE_KEY = "untertitelEngineConfig";
const SESSION_STORAGE_KEY = "untertitelActiveSession";
const MAX_TRANSCRIPT_LINES = 500;

const VALID_ENGLISH_MODES = new Set(["off", "blur", "on"]);

const DEFAULT_CONFIG = {
  sttEngine: "parakeet",
  mtEngine: "opus",
  glossary: "",
  englishMode: "off",
};

const session = {
  isCapturing: false,
  activeTabId: null,
  status: {
    state: "idle",
    detail: "Ready to capture active tab",
  },
  config: { ...DEFAULT_CONFIG },
  lastMetrics: null, // { latency_ms, stt_ms, mt_ms, queue_ms, stt_engine, mt_engine }
  currentDraft: null,
  transcript: [],
  iframeFullscreenActive: false,
};

function formatClock(date) {
  return date.toTimeString().slice(0, 8);
}

function normalizeEnglishMode(mode) {
  return VALID_ENGLISH_MODES.has(mode) ? mode : DEFAULT_CONFIG.englishMode;
}

async function loadSavedConfig() {
  try {
    const result = await chrome.storage.local.get([CONFIG_STORAGE_KEY, "untertitelOverlayPrefs"]);
    const saved = result && result[CONFIG_STORAGE_KEY];
    const overlayPrefs = result && result.untertitelOverlayPrefs;
    if (saved && typeof saved === "object") {
      const migratedMode = VALID_ENGLISH_MODES.has(saved.englishMode)
        ? saved.englishMode
        : overlayPrefs && VALID_ENGLISH_MODES.has(overlayPrefs.englishMode)
          ? overlayPrefs.englishMode
          : DEFAULT_CONFIG.englishMode;
      session.config = {
        sttEngine: saved.sttEngine || DEFAULT_CONFIG.sttEngine,
        mtEngine: saved.mtEngine || DEFAULT_CONFIG.mtEngine,
        glossary: typeof saved.glossary === "string" ? saved.glossary : "",
        englishMode: migratedMode,
      };
    } else if (overlayPrefs && VALID_ENGLISH_MODES.has(overlayPrefs.englishMode)) {
      session.config.englishMode = overlayPrefs.englishMode;
    }
  } catch {
    // Keep defaults
  }
  return { ...session.config };
}

function getStateSnapshot() {
  return {
    isCapturing: session.isCapturing,
    activeTabId: session.activeTabId,
    status: { ...session.status },
    config: { ...session.config },
    lastMetrics: session.lastMetrics ? { ...session.lastMetrics } : null,
    currentDraft: session.currentDraft ? { ...session.currentDraft } : null,
    transcript: session.transcript.slice(),
    iframeFullscreenActive: session.iframeFullscreenActive,
  };
}

function broadcastToRuntime(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function sendToCapturedTab(message) {
  if (session.activeTabId !== null) {
    chrome.tabs.sendMessage(session.activeTabId, message).catch(() => {});
    return;
  }
  bootReady
    .then(() => {
      if (session.activeTabId !== null) {
        chrome.tabs.sendMessage(session.activeTabId, message).catch(() => {});
      }
    })
    .catch(() => {});
}

async function hasOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ["USER_MEDIA"],
    justification: "Capture tab audio for local transcription",
  });

  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const resp = await chrome.runtime.sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_PING",
      });
      if (resp && resp.ok) return;
    } catch {
      // retry briefly
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

async function saveSessionRuntime() {
  try {
    if (!chrome.storage || !chrome.storage.session) return;
    await chrome.storage.session.set({
      [SESSION_STORAGE_KEY]: {
        isCapturing: session.isCapturing,
        activeTabId: session.activeTabId,
      },
    });
  } catch {
    // ignore storage errors
  }
}

async function hydrateSessionRuntime() {
  if (session.isCapturing && session.activeTabId !== null) {
    return;
  }
  try {
    if (!chrome.storage || !chrome.storage.session) return;
    const res = await chrome.storage.session.get([SESSION_STORAGE_KEY]);
    const saved = res && res[SESSION_STORAGE_KEY];
    if (saved && saved.isCapturing && typeof saved.activeTabId === "number") {
      if (await hasOffscreenDocument()) {
        session.isCapturing = true;
        session.activeTabId = saved.activeTabId;
      } else {
        await chrome.storage.session.remove([SESSION_STORAGE_KEY]);
      }
    }
  } catch {
    // ignore storage errors
  }
}

async function closeOffscreenDocumentIfExists() {
  let closed = false;
  try {
    if (await hasOffscreenDocument()) {
      try {
        await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "OFFSCREEN_STOP",
        });
      } catch {
        // ignore
      }
      await chrome.offscreen.closeDocument();
      closed = true;
    }
  } catch {
    // ignore
  }
  return closed;
}

async function injectOverlayIntoTab(tabId) {
  await chrome.scripting.insertCSS({
    target: { tabId, allFrames: true },
    files: ["content.css"],
  });
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["content.js"],
  });
}

async function updateEngineConfig(partialConfig) {
  await loadSavedConfig();
  const next = {
    ...session.config,
    ...partialConfig,
  };
  next.englishMode = normalizeEnglishMode(next.englishMode);
  session.config = next;
  await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: session.config });

  if (session.isCapturing && (await hasOffscreenDocument())) {
    chrome.runtime
      .sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_CONFIG",
        config: { ...session.config },
      })
      .catch(() => {});
  }

  const snapshot = getStateSnapshot();
  sendToCapturedTab({ type: "CONFIG_EVENT", config: { ...session.config } });
  broadcastToRuntime({ type: "STATE_UPDATE", state: snapshot });
  return snapshot;
}

async function startSubtitlesForTab(tabId) {
  await bootReady;
  await loadSavedConfig();
  await hydrateSessionRuntime();

  if (session.isCapturing) {
    await stopSubtitles();
    await new Promise((resolve) => setTimeout(resolve, 180));
  } else {
    // Always tear down any orphaned offscreen document left after SW sleep
    const closedOrphan = await closeOffscreenDocumentIfExists();
    if (closedOrphan) {
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }

  try {
    await injectOverlayIntoTab(tabId);
  } catch {
    throw new Error(
      "Cannot inject subtitle overlay on this page. Open a normal video or streaming tab first."
    );
  }

  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError || !id) {
        const rawMsg = chrome.runtime.lastError
          ? chrome.runtime.lastError.message
          : "Failed to acquire tabCapture stream ID.";
        if (rawMsg.toLowerCase().includes("active stream")) {
          reject(
            new Error(
              "This tab still has an active capture stream (usually after reloading the extension or sharing via localhost). Refresh this video tab (⌘R) once, then click Start Subtitles."
            )
          );
        } else {
          reject(new Error(rawMsg));
        }
        return;
      }
      resolve(id);
    });
  });

  await ensureOffscreenDocument();

  // Set session state before OFFSCREEN_START so fast WS_STATUS events aren't overwritten
  session.isCapturing = true;
  session.activeTabId = tabId;
  session.currentDraft = null;
  session.iframeFullscreenActive = false;
  session.status = {
    state: "loading",
    detail: "Connecting to ws://127.0.0.1:8765/ws...",
  };
  await saveSessionRuntime();

  const startResp = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "OFFSCREEN_START",
    streamId,
    tabId,
    config: { ...session.config },
  });

  if (!startResp || !startResp.ok) {
    session.isCapturing = false;
    session.activeTabId = null;
    session.status = { state: "idle", detail: "Ready to capture active tab" };
    await saveSessionRuntime();
    await closeOffscreenDocumentIfExists();
    throw new Error(
      (startResp && startResp.error) || "Offscreen audio capture failed to initialize."
    );
  }

  sendToCapturedTab({
    type: "OVERLAY_INIT",
    state: getStateSnapshot(),
  });

  broadcastToRuntime({
    type: "STATE_UPDATE",
    state: getStateSnapshot(),
  });

  return getStateSnapshot();
}

async function stopSubtitles() {
  await bootReady;
  const prevTabId = session.activeTabId;

  await closeOffscreenDocumentIfExists();

  if (prevTabId !== null) {
    chrome.tabs.sendMessage(prevTabId, { type: "OVERLAY_REMOVE" }).catch(() => {});
  }
  // Sweep all open tabs so orphaned overlays from a slept worker or tab switch are killed too
  try {
    const allTabs = await chrome.tabs.query({});
    allTabs.forEach((tab) => {
      if (typeof tab.id === "number" && tab.id !== prevTabId) {
        chrome.tabs.sendMessage(tab.id, { type: "OVERLAY_REMOVE" }).catch(() => {});
      }
    });
  } catch {
    // ignore tab query errors
  }

  session.isCapturing = false;
  session.activeTabId = null;
  session.currentDraft = null;
  session.iframeFullscreenActive = false;
  session.status = {
    state: "idle",
    detail: "Stopped · Ready to capture",
  };
  await saveSessionRuntime();

  broadcastToRuntime({
    type: "STATE_UPDATE",
    state: getStateSnapshot(),
  });

  return getStateSnapshot();
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await bootReady;
  if (session.isCapturing && session.activeTabId === tabId) {
    stopSubtitles().catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  await bootReady;
  if (
    session.isCapturing &&
    session.activeTabId === tabId &&
    changeInfo.status === "complete"
  ) {
    session.iframeFullscreenActive = false;
    injectOverlayIntoTab(tabId).catch(() => {});
  }
});

// Hydrate saved engine config and active capture session on service worker boot
const bootReady = Promise.all([loadSavedConfig(), hydrateSessionRuntime()]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === "offscreen") {
    return false;
  }

  switch (message.type) {
    case "GET_STATE": {
      bootReady
        .then(() => Promise.all([loadSavedConfig(), hydrateSessionRuntime()]))
        .then(() => sendResponse({ ok: true, state: getStateSnapshot() }))
        .catch(() => sendResponse({ ok: true, state: getStateSnapshot() }));
      return true;
    }

    case "UPDATE_CONFIG": {
      updateEngineConfig(message.config || {})
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: err ? err.message : String(err) }));
      return true;
    }

    case "START_CAPTURE": {
      const targetTabId = message.tabId;
      if (typeof targetTabId !== "number") {
        sendResponse({ ok: false, error: "No active tab ID provided." });
        return false;
      }
      startSubtitlesForTab(targetTabId)
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err ? err.message : String(err),
          });
        });
      return true;
    }

    case "STOP_CAPTURE": {
      stopSubtitles()
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => {
          sendResponse({ ok: false, error: err ? err.message : String(err) });
        });
      return true;
    }

    case "CLEAR_TRANSCRIPT": {
      session.transcript = [];
      session.currentDraft = null;
      session.lastMetrics = null;
      const snapshot = getStateSnapshot();
      sendToCapturedTab({ type: "TRANSCRIPT_CLEARED" });
      broadcastToRuntime({ type: "STATE_UPDATE", state: snapshot });
      sendResponse({ ok: true, state: snapshot });
      return false;
    }

    case "WS_STATUS": {
      session.status = {
        state: message.state || "listening",
        detail: message.detail || message.state || "Listening",
      };
      if (message.stt_engine) {
        session.config.sttEngine = message.stt_engine;
      }
      if (message.mt_engine === "opus" || message.mt_engine === "mlx-llm") {
        session.config.mtEngine = message.mt_engine;
      }
      const payload = {
        type: "STATUS_EVENT",
        status: { ...session.status },
        config: { ...session.config },
      };
      sendToCapturedTab(payload);
      broadcastToRuntime(payload);
      return false;
    }

    case "WS_SUBTITLE_DRAFT": {
      session.currentDraft = {
        de: message.de || "",
        en: message.en || "",
        latency_ms: Number(message.latency_ms) || 0,
        stt_ms: Number(message.stt_ms) || 0,
        mt_ms: Number(message.mt_ms) || 0,
        queue_ms: Number(message.queue_ms) || 0,
        mt_engine: message.mt_engine || (session.config.englishMode === "off" ? "off" : session.config.mtEngine),
      };
      const payload = {
        type: "SUBTITLE_DRAFT_EVENT",
        draft: { ...session.currentDraft },
      };
      sendToCapturedTab(payload);
      broadcastToRuntime(payload);
      return false;
    }

    case "WS_SUBTITLE": {
      const entry = {
        id: message.id ?? Date.now(),
        de: message.de || "",
        en: message.en || "",
        latency_ms: Number(message.latency_ms) || 0,
        stt_ms: Number(message.stt_ms) || 0,
        mt_ms: Number(message.mt_ms) || 0,
        queue_ms: Number(message.queue_ms) || 0,
        stt_engine: message.stt_engine || session.config.sttEngine,
        mt_engine: message.mt_engine || (session.config.englishMode === "off" ? "off" : session.config.mtEngine),
        time: formatClock(new Date()),
      };
      session.currentDraft = null;
      session.lastMetrics = {
        latency_ms: entry.latency_ms,
        stt_ms: entry.stt_ms,
        mt_ms: entry.mt_ms,
        queue_ms: entry.queue_ms,
        stt_engine: entry.stt_engine,
        mt_engine: entry.mt_engine,
      };
      session.transcript.push(entry);
      if (session.transcript.length > MAX_TRANSCRIPT_LINES) {
        session.transcript.shift();
      }
      const payload = {
        type: "SUBTITLE_FINAL_EVENT",
        subtitle: entry,
        metrics: { ...session.lastMetrics },
      };
      sendToCapturedTab(payload);
      broadcastToRuntime(payload);
      return false;
    }

    case "OFFSCREEN_STREAM_ENDED": {
      stopSubtitles().catch(() => {});
      return false;
    }

    case "FULLSCREEN_STATE": {
      if (sender.tab && sender.tab.id === session.activeTabId) {
        session.iframeFullscreenActive = Boolean(message.active);
        sendToCapturedTab({
          type: "IFRAME_FULLSCREEN_UPDATE",
          active: session.iframeFullscreenActive,
        });
      }
      return false;
    }

    case "ENSURE_TAB_INJECTED": {
      if (session.isCapturing && sender.tab && sender.tab.id === session.activeTabId) {
        injectOverlayIntoTab(sender.tab.id).catch(() => {});
      }
      return false;
    }

    case "VIDEO_CONTROL_REQUEST": {
      if (sender.tab && sender.tab.id === session.activeTabId) {
        sendToCapturedTab({
          type: "VIDEO_CONTROL_EXECUTE",
          action: message.action,
        });
      }
      return false;
    }

    default:
      return false;
  }
});
