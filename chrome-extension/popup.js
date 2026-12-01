/**
 * Untertitel Studio — Phase 3.5 Extension Popup Controller
 * - Rock-steady single-line status (zero layout jump) + live STT / MT / Queue telemetry
 * - Synced 3-state English toggle (Off/Skipped -> Blur -> On) controlling backend MT skip
 * - Live STT engine & Translator selectors + persisted Topic / Glossary hint
 * - Synchronous chrome.sidePanel.open() inside click gesture
 */

const toggleBtn = document.getElementById("toggleBtn");
const sidePanelBtn = document.getElementById("sidePanelBtn");
const statusDot = document.getElementById("statusDot");
const statusLabel = document.getElementById("statusLabel");
const statusDetail = document.getElementById("statusDetail");
const latencyTotal = document.getElementById("latencyTotal");
const sttMsEl = document.getElementById("sttMs");
const mtMsEl = document.getElementById("mtMs");
const queueMsEl = document.getElementById("queueMs");
const offlineHint = document.getElementById("offlineHint");
const errorBox = document.getElementById("errorBox");

const englishModeBtn = document.getElementById("englishModeBtn");
const sttSelect = document.getElementById("sttSelect");
const mtSelect = document.getElementById("mtSelect");
const mtPausedNote = document.getElementById("mtPausedNote");
const glossaryInput = document.getElementById("glossaryInput");
const glossaryApplyBtn = document.getElementById("glossaryApplyBtn");
const glossarySaved = document.getElementById("glossarySaved");

const EN_MODES = ["off", "blur", "on"];

let currentTabId = null;
let currentWindowId = null;
let isCapturing = false;
let serverOnlineWhenIdle = true;
let currentEnglishMode = "off";

function showError(msg) {
  if (!msg) {
    errorBox.textContent = "";
    errorBox.classList.remove("visible");
    return;
  }
  errorBox.textContent = msg;
  errorBox.classList.add("visible");
}

function normalizeEnglishMode(mode) {
  return EN_MODES.includes(mode) ? mode : "off";
}

function nextEnglishMode(mode) {
  const idx = EN_MODES.indexOf(normalizeEnglishMode(mode));
  return EN_MODES[(idx + 1) % EN_MODES.length];
}

function renderEnglishMode(mode) {
  currentEnglishMode = normalizeEnglishMode(mode);
  englishModeBtn.classList.remove("mode-blur", "mode-on");

  if (currentEnglishMode === "blur") {
    englishModeBtn.textContent = "Blur (Hover)";
    englishModeBtn.classList.add("mode-blur");
  } else if (currentEnglishMode === "on") {
    englishModeBtn.textContent = "Shown";
    englishModeBtn.classList.add("mode-on");
  } else {
    englishModeBtn.textContent = "Off (Skipped)";
  }

  const isOff = currentEnglishMode === "off";
  mtSelect.classList.toggle("dimmed", isOff);
  mtPausedNote.textContent = isOff ? "Paused while EN is Off" : "Active";
}

function renderMetrics(metrics) {
  if (!metrics) {
    latencyTotal.textContent = "— ms";
    sttMsEl.textContent = "—";
    mtMsEl.textContent = currentEnglishMode === "off" ? "off" : "—";
    queueMsEl.textContent = "—";
    return;
  }
  latencyTotal.textContent = `${metrics.latency_ms ?? 0} ms`;
  sttMsEl.textContent = `${metrics.stt_ms ?? 0}ms`;
  const mtSkipped = metrics.mt_engine === "off" || (currentEnglishMode === "off" && !metrics.mt_ms);
  mtMsEl.textContent = mtSkipped ? "off" : `${metrics.mt_ms ?? 0}ms`;
  queueMsEl.textContent = `${metrics.queue_ms ?? 0}ms`;
}

function renderConfig(config) {
  if (!config) return;
  if (config.sttEngine && sttSelect.value !== config.sttEngine) {
    sttSelect.value = config.sttEngine;
  }
  if (config.mtEngine && mtSelect.value !== config.mtEngine) {
    mtSelect.value = config.mtEngine;
  }
  if (config.englishMode) {
    renderEnglishMode(config.englishMode);
  }
  if (
    typeof config.glossary === "string" &&
    document.activeElement !== glossaryInput &&
    glossaryInput.value !== config.glossary
  ) {
    glossaryInput.value = config.glossary;
  }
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
    label = "Loading Model";
  } else {
    dotClass = serverOnlineWhenIdle ? "listening" : "offline";
    label = serverOnlineWhenIdle ? "Server Ready" : "Server Offline";
    showOffline = !serverOnlineWhenIdle;
  }

  const finalDetail =
    detail ||
    (capturing
      ? "Streaming tab audio to 127.0.0.1:8765"
      : "Click Start Subtitles on any video tab.");

  statusDot.className = `dot ${dotClass}`;
  statusLabel.textContent = label;
  statusDetail.textContent = finalDetail;
  statusDetail.title = finalDetail;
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
  renderConfig(sessionState.config);
  renderStatus(sessionState.status, sessionState.isCapturing);
  renderMetrics(sessionState.lastMetrics);
}

function pushConfigUpdate(partial) {
  chrome.runtime.sendMessage({ type: "UPDATE_CONFIG", config: partial }, (resp) => {
    if (chrome.runtime.lastError) return;
    if (resp && resp.state) {
      applySessionState(resp.state);
    }
  });
}

function flashGlossarySaved() {
  glossarySaved.classList.add("visible");
  setTimeout(() => glossarySaved.classList.remove("visible"), 1400);
}

async function initializePopup() {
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
      renderEnglishMode("off");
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

englishModeBtn.addEventListener("click", () => {
  const next = nextEnglishMode(currentEnglishMode);
  renderEnglishMode(next);
  pushConfigUpdate({ englishMode: next });
});

sttSelect.addEventListener("change", () => {
  pushConfigUpdate({ sttEngine: sttSelect.value });
});

mtSelect.addEventListener("change", () => {
  pushConfigUpdate({ mtEngine: mtSelect.value });
});

glossaryApplyBtn.addEventListener("click", () => {
  pushConfigUpdate({ glossary: glossaryInput.value.trim() });
  flashGlossarySaved();
});

glossaryInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    pushConfigUpdate({ glossary: glossaryInput.value.trim() });
    flashGlossarySaved();
  }
});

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

      // Ensure latest settings are persisted before starting capture
      await chrome.runtime.sendMessage({
        type: "UPDATE_CONFIG",
        config: {
          sttEngine: sttSelect.value,
          mtEngine: mtSelect.value,
          glossary: glossaryInput.value.trim(),
          englishMode: currentEnglishMode,
        },
      });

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
    if (message.config) renderConfig(message.config);
  } else if (message.type === "SUBTITLE_FINAL_EVENT" && message.metrics) {
    renderMetrics(message.metrics);
  } else if (message.type === "SUBTITLE_DRAFT_EVENT" && message.draft) {
    renderMetrics(message.draft);
  }
});

initializePopup();
