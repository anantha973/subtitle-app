/**
 * Untertitel Studio — Extension Popup Controller
 * - Displays live server & pipeline status (Listening, Transcribing, Loading, Server Offline)
 * - Toggles Start / Stop Subtitles on the current active tab
 * - Opens Side Panel synchronously inside the user gesture handler
 */

const toggleBtn = document.getElementById("toggleBtn");
const sidePanelBtn = document.getElementById("sidePanelBtn");
const statusDot = document.getElementById("statusDot");
const statusLabel = document.getElementById("statusLabel");
const statusDetail = document.getElementById("statusDetail");
const offlineHint = document.getElementById("offlineHint");
const errorBox = document.getElementById("errorBox");

let currentTabId = null;
let currentWindowId = null;
let isCapturing = false;
let serverOnlineWhenIdle = true;

function showError(msg) {
  if (!msg) {
    errorBox.textContent = "";
    errorBox.classList.remove("visible");
    return;
  }
  errorBox.textContent = msg;
  errorBox.classList.add("visible");
}

function renderStatus(status, capturing) {
  const state = (status && status.state) || "idle";
  const detail = (status && status.detail) || "";

  let dotClass = "";
  let label = "Ready";
  let showOffline = false;

  if (!capturing && !serverOnlineWhenIdle) {
    dotClass = "offline";
    label = "Server Offline";
    showOffline = true;
  } else if (state === "offline") {
    dotClass = "offline";
    label = "Server Offline";
    showOffline = true;
  } else if (state === "listening") {
    dotClass = "listening";
    label = "Listening";
  } else if (state === "transcribing") {
    dotClass = "transcribing";
    label = "Transcribing";
  } else if (state === "loading") {
    dotClass = "loading";
    label = "Connecting";
  } else {
    dotClass = serverOnlineWhenIdle ? "listening" : "offline";
    label = serverOnlineWhenIdle ? "Server Ready" : "Server Offline";
    showOffline = !serverOnlineWhenIdle;
  }

  statusDot.className = `dot ${dotClass}`;
  statusLabel.textContent = label;
  statusDetail.textContent =
    detail || (capturing ? "Streaming tab audio to 127.0.0.1:8765" : "Click Start Subtitles on any video tab.");
  offlineHint.classList.toggle("visible", showOffline);
}

function renderButtons(capturing) {
  isCapturing = Boolean(capturing);
  if (isCapturing) {
    toggleBtn.textContent = "Stop Subtitles";
    toggleBtn.className = "btn-danger";
  } else {
    toggleBtn.textContent = "Start Subtitles";
    toggleBtn.className = "btn-primary";
  }
}

async function probeLocalServer() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1400);
  try {
    const res = await fetch("http://127.0.0.1:8765/", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    serverOnlineWhenIdle = res.ok;
  } catch {
    serverOnlineWhenIdle = false;
  } finally {
    clearTimeout(timer);
  }
}

function applySessionState(sessionState) {
  if (!sessionState) return;
  renderButtons(sessionState.isCapturing);
  renderStatus(sessionState.status, sessionState.isCapturing);
}

async function initializePopup() {
  // Resolve current tab & window immediately so sidePanel.open() stays synchronous on click
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs[0]) {
      currentTabId = tabs[0].id;
      currentWindowId = tabs[0].windowId;
    }
  });

  chrome.runtime.sendMessage({ type: "GET_STATE" }, async (resp) => {
    if (chrome.runtime.lastError || !resp || !resp.ok) {
      await probeLocalServer();
      renderButtons(false);
      renderStatus({ state: "idle", detail: "" }, false);
      return;
    }

    if (!resp.state.isCapturing) {
      await probeLocalServer();
    } else {
      serverOnlineWhenIdle = true;
    }
    applySessionState(resp.state);
  });
}

toggleBtn.addEventListener("click", async () => {
  showError("");
  toggleBtn.disabled = true;

  try {
    if (isCapturing) {
      const resp = await chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
      if (resp && resp.state) {
        await probeLocalServer();
        applySessionState(resp.state);
      }
    } else {
      let targetTabId = currentTabId;
      if (targetTabId === null) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        targetTabId = tabs && tabs[0] ? tabs[0].id : null;
      }
      if (targetTabId === null) {
        showError("No active browser tab found.");
        return;
      }

      const resp = await chrome.runtime.sendMessage({
        type: "START_CAPTURE",
        tabId: targetTabId,
      });

      if (!resp || !resp.ok) {
        showError((resp && resp.error) || "Failed to start tab audio capture.");
      } else if (resp.state) {
        applySessionState(resp.state);
      }
    }
  } catch (err) {
    showError(err ? err.message : String(err));
  } finally {
    toggleBtn.disabled = false;
  }
});

// CRITICAL: Keep chrome.sidePanel.open() synchronous inside user gesture (no prior await)
sidePanelBtn.addEventListener("click", () => {
  showError("");
  if (typeof currentWindowId === "number") {
    chrome.sidePanel
      .open({ windowId: currentWindowId })
      .then(() => window.close())
      .catch((err) => showError(err ? err.message : "Unable to open side panel."));
  } else {
    chrome.windows.getCurrent((win) => {
      if (win && typeof win.id === "number") {
        chrome.sidePanel
          .open({ windowId: win.id })
          .then(() => window.close())
          .catch((err) => showError(err ? err.message : "Unable to open side panel."));
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message) return;
  if (message.type === "STATE_UPDATE" && message.state) {
    applySessionState(message.state);
  } else if (message.type === "STATUS_EVENT" && message.status) {
    renderStatus(message.status, isCapturing);
  }
});

initializePopup();
