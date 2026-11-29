/**
 * MV3 Background Service Worker
 * Coordinates tabCapture stream IDs, Offscreen Document lifecycle,
 * all-frame content overlay injection, fullscreen frame arbitration,
 * cross-frame video playback controls, and side panel transcript state.
 */

const OFFSCREEN_URL = "offscreen.html";
const MAX_TRANSCRIPT_LINES = 500;

const session = {
  isCapturing: false,
  activeTabId: null,
  status: {
    state: "idle",
    detail: "Ready to capture active tab",
  },
  currentDraft: null,
  transcript: [],
  iframeFullscreenActive: false,
};

function formatClock(date) {
  return date.toTimeString().slice(0, 8);
}

function getStateSnapshot() {
  return {
    isCapturing: session.isCapturing,
    activeTabId: session.activeTabId,
    status: { ...session.status },
    currentDraft: session.currentDraft ? { ...session.currentDraft } : null,
    transcript: session.transcript.slice(),
    iframeFullscreenActive: session.iframeFullscreenActive,
  };
}

function broadcastToRuntime(message) {
  chrome.runtime.sendMessage(message).catch(() => {
    // Popup or side panel may be closed
  });
}

function sendToCapturedTab(message) {
  if (session.activeTabId === null) return;
  chrome.tabs.sendMessage(session.activeTabId, message).catch(() => {
    // Frame may not be ready or tab navigated
  });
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

  // Confirm offscreen listener is ready before dispatching streamId
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const resp = await chrome.runtime.sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_PING",
      });
      if (resp && resp.ok) return;
    } catch {
      // Wait briefly and retry
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

async function closeOffscreenDocumentIfExists() {
  try {
    if (await hasOffscreenDocument()) {
      try {
        await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "OFFSCREEN_STOP",
        });
      } catch {
        // ignore if already unloading
      }
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // ignore close errors
  }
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

async function startSubtitlesForTab(tabId) {
  if (session.isCapturing) {
    await stopSubtitles();
  }

  // 1. Inject overlay into all frames (content.js guards against duplicate injection)
  try {
    await injectOverlayIntoTab(tabId);
  } catch (err) {
    throw new Error(
      "Cannot inject subtitle overlay on this page. Open a normal video or streaming tab first."
    );
  }

  // 2. Obtain MV3 tabCapture media stream ID for the active tab
  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError || !id) {
        reject(
          new Error(
            chrome.runtime.lastError
              ? chrome.runtime.lastError.message
              : "Failed to acquire tabCapture stream ID."
          )
        );
        return;
      }
      resolve(id);
    });
  });

  // 3. Create offscreen document safely (checking chrome.runtime.getContexts first)
  await ensureOffscreenDocument();

  // 4. Start AudioWorklet + WebSocket pipeline inside offscreen document
  const startResp = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "OFFSCREEN_START",
    streamId,
    tabId,
  });

  if (!startResp || !startResp.ok) {
    await closeOffscreenDocumentIfExists();
    throw new Error(
      (startResp && startResp.error) || "Offscreen audio capture failed to initialize."
    );
  }

  session.isCapturing = true;
  session.activeTabId = tabId;
  session.currentDraft = null;
  session.iframeFullscreenActive = false;
  session.status = {
    state: "loading",
    detail: "Connecting to ws://127.0.0.1:8765/ws...",
  };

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
  const prevTabId = session.activeTabId;

  await closeOffscreenDocumentIfExists();

  if (prevTabId !== null) {
    chrome.tabs.sendMessage(prevTabId, { type: "OVERLAY_REMOVE" }).catch(() => {});
  }

  session.isCapturing = false;
  session.activeTabId = null;
  session.currentDraft = null;
  session.iframeFullscreenActive = false;
  session.status = {
    state: "idle",
    detail: "Stopped · Ready to capture",
  };

  broadcastToRuntime({
    type: "STATE_UPDATE",
    state: getStateSnapshot(),
  });

  return getStateSnapshot();
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (session.isCapturing && session.activeTabId === tabId) {
    stopSubtitles().catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === "offscreen") {
    return false;
  }

  switch (message.type) {
    case "GET_STATE": {
      sendResponse({ ok: true, state: getStateSnapshot() });
      return false;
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
      const payload = {
        type: "STATUS_EVENT",
        status: { ...session.status },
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
        time: formatClock(new Date()),
      };
      session.currentDraft = null;
      session.transcript.push(entry);
      if (session.transcript.length > MAX_TRANSCRIPT_LINES) {
        session.transcript.shift();
      }
      const payload = {
        type: "SUBTITLE_FINAL_EVENT",
        subtitle: entry,
      };
      sendToCapturedTab(payload);
      broadcastToRuntime(payload);
      return false;
    }

    case "OFFSCREEN_STREAM_ENDED": {
      if (session.isCapturing) {
        stopSubtitles().catch(() => {});
      }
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
