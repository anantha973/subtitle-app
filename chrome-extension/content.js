/**
 * Untertitel Studio — Phase 3 In-Page & Fullscreen Frosted Subtitle Overlay
 * - Cross-origin iframe fullscreen handoff
 * - Compact top drag grip + persisted position & preferences in chrome.storage.local
 * - Toggleable 7-second idle auto-fade (wakes instantly on speech or pointer hover)
 * - Live subtitle_draft smoothly below latest finalized line
 * - Hover toolbar: A-/A+, Last 3 Lines, Blur EN, Auto-Fade, -3s, Play/Pause, Hide
 */
(() => {
  if (window.__untertitelExtLoaded) {
    return;
  }
  window.__untertitelExtLoaded = true;

  const STORAGE_KEY = "untertitelOverlayPrefs";
  const IS_TOP_FRAME = window === window.top;
  const IDLE_FADE_MS = 7000;

  const DEFAULT_PREFS = {
    fontSize: 22,
    showLast3: false,
    blurEnglish: false,
    autoFade: true,
    position: null,
  };

  const state = {
    active: false,
    hidden: false,
    iframeFullscreenActive: false,
    status: { state: "loading", detail: "Connecting to local server..." },
    subtitles: [],
    draft: null,
    prefs: { ...DEFAULT_PREFS },
    dragMoved: false,
    hovered: false,
  };

  let rootEl = null;
  let cardEl = null;
  let statusDotEl = null;
  let statusTextEl = null;
  let linesEl = null;
  let last3Btn = null;
  let blurBtn = null;
  let fadeBtn = null;
  let playPauseBtn = null;
  let restoreBtn = null;
  let fadeTimer = null;

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function clearFadeTimer() {
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
  }

  function wakeOverlayAndScheduleFade() {
    if (!rootEl) return;
    rootEl.classList.remove("ut-idle-faded");
    clearFadeTimer();

    if (!state.active || state.hidden || !state.prefs.autoFade || state.hovered) {
      return;
    }
    if (state.status.state === "offline" || state.draft) {
      return;
    }
    if (state.subtitles.length === 0) {
      return;
    }

    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (rootEl && state.active && !state.hidden && state.prefs.autoFade && !state.hovered && !state.draft) {
        rootEl.classList.add("ut-idle-faded");
      }
    }, IDLE_FADE_MS);
  }

  function isNonIframeFullscreen() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    return Boolean(fsEl && fsEl.tagName !== "IFRAME");
  }

  function getFullscreenMountElement() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.tagName !== "IFRAME") {
      return fsEl;
    }
    return null;
  }

  function shouldShowInThisFrame() {
    if (!state.active) return false;
    if (isNonIframeFullscreen()) return true;
    return IS_TOP_FRAME && !state.iframeFullscreenActive;
  }

  function loadPreferences() {
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      const saved = result && result[STORAGE_KEY];
      if (saved && typeof saved === "object") {
        state.prefs = {
          fontSize:
            typeof saved.fontSize === "number"
              ? clamp(saved.fontSize, 14, 40)
              : DEFAULT_PREFS.fontSize,
          showLast3: Boolean(saved.showLast3),
          blurEnglish: Boolean(saved.blurEnglish),
          autoFade: typeof saved.autoFade === "boolean" ? saved.autoFade : DEFAULT_PREFS.autoFade,
          position:
            saved.position &&
            typeof saved.position.leftPx === "number" &&
            typeof saved.position.topPx === "number"
              ? saved.position
              : null,
        };
      }
      applyPosition();
      renderOverlay();
      wakeOverlayAndScheduleFade();
    });
  }

  function savePreferences(partial) {
    state.prefs = { ...state.prefs, ...partial };
    chrome.storage.local.set({ [STORAGE_KEY]: state.prefs });
    applyPosition();
    renderOverlay();
    wakeOverlayAndScheduleFade();
  }

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) return null;
    const playing = videos.find((v) => !v.paused && v.readyState >= 2);
    if (playing) return playing;
    videos.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return videos[0];
  }

  function executeVideoActionLocally(action) {
    const video = findPrimaryVideo();
    if (!video) return false;
    if (action === "rewind3") {
      video.currentTime = Math.max(0, (video.currentTime || 0) - 3);
      return true;
    }
    if (action === "toggle_play") {
      if (video.paused) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
      updatePlayPauseLabel(video);
      return true;
    }
    return false;
  }

  function requestVideoAction(action) {
    if (!executeVideoActionLocally(action)) {
      chrome.runtime
        .sendMessage({ type: "VIDEO_CONTROL_REQUEST", action })
        .catch(() => {});
    }
  }

  function updatePlayPauseLabel(video) {
    if (!playPauseBtn) return;
    const target = video || findPrimaryVideo();
    if (!target) {
      playPauseBtn.textContent = "Play/Pause";
      return;
    }
    playPauseBtn.textContent = target.paused ? "Play" : "Pause";
  }

  function applyPosition() {
    if (!rootEl) return;
    const pos = state.prefs.position;
    if (pos && typeof pos.leftPx === "number" && typeof pos.topPx === "number") {
      const maxLeft = Math.max(12, window.innerWidth - rootEl.offsetWidth - 12);
      const maxTop = Math.max(12, window.innerHeight - Math.max(90, rootEl.offsetHeight) - 12);
      rootEl.classList.add("ut-custom-pos");
      rootEl.style.left = `${clamp(pos.leftPx, 12, maxLeft)}px`;
      rootEl.style.top = `${clamp(pos.topPx, 12, maxTop)}px`;
    } else {
      rootEl.classList.remove("ut-custom-pos");
      rootEl.style.left = "50%";
      rootEl.style.top = "";
    }
  }

  function ensureDomCreated() {
    if (rootEl) return;

    rootEl = document.createElement("div");
    rootEl.id = "ut-ext-root";
    rootEl.className = "ut-invisible";

    cardEl = document.createElement("div");
    cardEl.className = "ut-card";

    cardEl.addEventListener("mouseenter", () => {
      state.hovered = true;
      wakeOverlayAndScheduleFade();
    });
    cardEl.addEventListener("mouseleave", () => {
      state.hovered = false;
      wakeOverlayAndScheduleFade();
    });

    // Sleek compact top drag grip
    const gripRow = document.createElement("div");
    gripRow.className = "ut-drag-grip-row";
    gripRow.title = "Drag to reposition subtitles";
    const gripBar = document.createElement("div");
    gripBar.className = "ut-drag-grip";
    gripRow.appendChild(gripBar);

    const toolbar = document.createElement("div");
    toolbar.className = "ut-toolbar";

    const statusGroup = document.createElement("div");
    statusGroup.className = "ut-status-group";
    statusDotEl = document.createElement("span");
    statusDotEl.className = "ut-status-dot";
    statusTextEl = document.createElement("span");
    statusTextEl.textContent = "Listening";
    statusGroup.append(statusDotEl, statusTextEl);

    const controls = document.createElement("div");
    controls.className = "ut-controls";

    const makeBtn = (label, title, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ut-btn";
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onClick();
      });
      return btn;
    };

    const minusBtn = makeBtn("A−", "Decrease font size", () => {
      savePreferences({ fontSize: clamp(state.prefs.fontSize - 2, 14, 40) });
    });
    const plusBtn = makeBtn("A+", "Increase font size", () => {
      savePreferences({ fontSize: clamp(state.prefs.fontSize + 2, 14, 40) });
    });
    last3Btn = makeBtn("Last 3", "Toggle last 3 finalized lines", () => {
      savePreferences({ showLast3: !state.prefs.showLast3 });
    });
    blurBtn = makeBtn("Blur EN", "Blur English line (reveal on hover)", () => {
      savePreferences({ blurEnglish: !state.prefs.blurEnglish });
    });
    fadeBtn = makeBtn("Auto-Fade", "Fade softly after 7s of silence", () => {
      savePreferences({ autoFade: !state.prefs.autoFade });
    });
    const rewindBtn = makeBtn("-3s", "Rewind video 3 seconds", () => {
      requestVideoAction("rewind3");
    });
    playPauseBtn = makeBtn("Play/Pause", "Toggle video Play/Pause", () => {
      requestVideoAction("toggle_play");
    });
    const hideBtn = makeBtn("Hide", "Hide subtitle overlay", () => {
      state.hidden = true;
      clearFadeTimer();
      syncMountAndVisibility();
    });

    controls.append(minusBtn, plusBtn, last3Btn, blurBtn, fadeBtn, rewindBtn, playPauseBtn, hideBtn);
    toolbar.append(statusGroup, controls);

    linesEl = document.createElement("div");
    linesEl.className = "ut-lines";

    cardEl.append(gripRow, toolbar, linesEl);
    rootEl.appendChild(cardEl);

    restoreBtn = document.createElement("button");
    restoreBtn.id = "ut-ext-restore";
    restoreBtn.type = "button";
    restoreBtn.className = "ut-invisible";
    restoreBtn.textContent = "Show Subtitles";
    restoreBtn.addEventListener("click", () => {
      state.hidden = false;
      syncMountAndVisibility();
      wakeOverlayAndScheduleFade();
    });

    // Pointer-capture dragging via grip bar or card background (buttons & German click safe)
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    cardEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      if (ev.target && ev.target.closest("button")) return;

      const rect = rootEl.getBoundingClientRect();
      dragging = true;
      state.dragMoved = false;
      startX = ev.clientX;
      startY = ev.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      wakeOverlayAndScheduleFade();

      cardEl.setPointerCapture(ev.pointerId);
    });

    cardEl.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!state.dragMoved && Math.hypot(dx, dy) < 4) {
        return;
      }
      state.dragMoved = true;
      cardEl.classList.add("ut-dragging");

      const maxLeft = Math.max(12, window.innerWidth - rootEl.offsetWidth - 12);
      const maxTop = Math.max(12, window.innerHeight - rootEl.offsetHeight - 12);
      const nextLeft = clamp(originLeft + dx, 12, maxLeft);
      const nextTop = clamp(originTop + dy, 12, maxTop);

      rootEl.classList.add("ut-custom-pos");
      rootEl.style.left = `${nextLeft}px`;
      rootEl.style.top = `${nextTop}px`;
    });

    const finishDrag = (ev) => {
      if (!dragging) return;
      dragging = false;
      cardEl.classList.remove("ut-dragging");
      try {
        cardEl.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      if (state.dragMoved) {
        const rect = rootEl.getBoundingClientRect();
        savePreferences({
          position: { leftPx: Math.round(rect.left), topPx: Math.round(rect.top) },
        });
        setTimeout(() => {
          state.dragMoved = false;
        }, 60);
      }
    };

    cardEl.addEventListener("pointerup", finishDrag);
    cardEl.addEventListener("pointercancel", finishDrag);
  }

  function syncMountAndVisibility() {
    if (!state.active) {
      clearFadeTimer();
      if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
      if (restoreBtn && restoreBtn.parentNode) restoreBtn.parentNode.removeChild(restoreBtn);
      return;
    }

    ensureDomCreated();

    const fsMount = getFullscreenMountElement();
    const mountParent = fsMount || document.documentElement || document.body;
    if (mountParent && rootEl.parentNode !== mountParent) {
      mountParent.appendChild(rootEl);
    }
    if (mountParent && restoreBtn.parentNode !== mountParent) {
      mountParent.appendChild(restoreBtn);
    }

    const visibleHere = shouldShowInThisFrame();
    if (!visibleHere) {
      rootEl.classList.add("ut-invisible");
      restoreBtn.classList.add("ut-invisible");
      return;
    }

    if (state.hidden) {
      rootEl.classList.add("ut-invisible");
      restoreBtn.classList.remove("ut-invisible");
    } else {
      rootEl.classList.remove("ut-invisible");
      restoreBtn.classList.add("ut-invisible");
      applyPosition();
    }
  }

  function renderOverlay() {
    if (!rootEl || !linesEl) return;

    const st = state.status.state || "listening";
    statusDotEl.className = `ut-status-dot ut-state-${st}`;
    statusTextEl.textContent = state.status.detail || st;

    last3Btn.classList.toggle("ut-active", state.prefs.showLast3);
    blurBtn.classList.toggle("ut-active", state.prefs.blurEnglish);
    fadeBtn.classList.toggle("ut-active", state.prefs.autoFade);
    updatePlayPauseLabel();

    const deSize = state.prefs.fontSize;
    const enSize = Math.max(12, Math.round(deSize * 0.74));
    const finalizedVisible = state.prefs.showLast3
      ? state.subtitles.slice(-3)
      : state.subtitles.slice(-1);

    const hasDraft = Boolean(state.draft && (state.draft.de || state.draft.en));
    linesEl.textContent = "";

    cardEl.classList.toggle(
      "ut-show-toolbar",
      st === "offline" || (finalizedVisible.length === 0 && !hasDraft)
    );

    if (finalizedVisible.length === 0 && !hasDraft) {
      const emptyEl = document.createElement("p");
      emptyEl.className = "ut-empty";
      emptyEl.textContent =
        st === "offline"
          ? "Local server offline — run python server.py on 127.0.0.1:8765"
          : "Listening for German speech...";
      linesEl.appendChild(emptyEl);
      return;
    }

    finalizedVisible.forEach((item, idx) => {
      const isLatest = idx === finalizedVisible.length - 1;
      const entryEl = document.createElement("div");
      entryEl.className = `ut-entry${isLatest ? "" : " ut-history-dim"}`;

      const deEl = document.createElement("p");
      deEl.className = "ut-de";
      deEl.style.fontSize = `${isLatest ? deSize : Math.max(13, deSize - 5)}px`;
      deEl.title = "Click German text to Play/Pause video";
      deEl.textContent = item.de;
      deEl.addEventListener("click", (ev) => {
        if (state.dragMoved) return;
        ev.stopPropagation();
        requestVideoAction("toggle_play");
      });

      const enEl = document.createElement("p");
      enEl.className = `ut-en${state.prefs.blurEnglish ? " ut-blurred" : ""}`;
      enEl.style.fontSize = `${isLatest ? enSize : Math.max(11, enSize - 3)}px`;
      if (state.prefs.blurEnglish) {
        enEl.title = "Hover to reveal English translation";
      }
      enEl.textContent = item.en;

      entryEl.append(deEl, enEl);
      linesEl.appendChild(entryEl);
    });

    if (hasDraft) {
      const draftBox = document.createElement("div");
      draftBox.className =
        finalizedVisible.length > 0 ? "ut-draft" : "ut-draft ut-draft-solo";

      if (state.draft.de) {
        const draftDe = document.createElement("p");
        draftDe.className = "ut-draft-de";
        draftDe.style.fontSize = `${Math.max(14, deSize - 2)}px`;
        draftDe.title = "Click German text to Play/Pause video";
        draftDe.textContent = state.draft.de;
        draftDe.addEventListener("click", (ev) => {
          if (state.dragMoved) return;
          ev.stopPropagation();
          requestVideoAction("toggle_play");
        });
        draftBox.appendChild(draftDe);
      }

      if (state.draft.en) {
        const draftEn = document.createElement("p");
        draftEn.className = `ut-draft-en${state.prefs.blurEnglish ? " ut-blurred" : ""}`;
        draftEn.style.fontSize = `${Math.max(12, enSize - 1)}px`;
        draftEn.textContent = state.draft.en;
        draftBox.appendChild(draftEn);
      }

      linesEl.appendChild(draftBox);
    }
  }

  function handleFullscreenChange() {
    const activeNonIframe = isNonIframeFullscreen();
    if (!IS_TOP_FRAME) {
      chrome.runtime
        .sendMessage({ type: "FULLSCREEN_STATE", active: activeNonIframe })
        .catch(() => {});
    }
    syncMountAndVisibility();
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
  window.addEventListener("resize", () => {
    if (state.active && !state.hidden) {
      applyPosition();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[STORAGE_KEY]) return;
    const next = changes[STORAGE_KEY].newValue;
    if (next && typeof next === "object") {
      state.prefs = { ...DEFAULT_PREFS, ...next };
      applyPosition();
      renderOverlay();
      wakeOverlayAndScheduleFade();
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;

    switch (message.type) {
      case "OVERLAY_INIT": {
        const snap = message.state || {};
        state.active = true;
        state.hidden = false;
        state.status = snap.status || { state: "listening", detail: "Listening" };
        state.subtitles = Array.isArray(snap.transcript) ? snap.transcript.slice(-20) : [];
        state.draft = snap.currentDraft || null;
        state.iframeFullscreenActive = Boolean(snap.iframeFullscreenActive);
        ensureDomCreated();
        loadPreferences();
        syncMountAndVisibility();
        renderOverlay();
        wakeOverlayAndScheduleFade();
        break;
      }

      case "OVERLAY_REMOVE": {
        state.active = false;
        state.hidden = false;
        state.draft = null;
        syncMountAndVisibility();
        break;
      }

      case "STATUS_EVENT": {
        if (!state.active) return;
        state.status = message.status || state.status;
        renderOverlay();
        if (state.status.state === "offline") {
          wakeOverlayAndScheduleFade();
        }
        break;
      }

      case "SUBTITLE_DRAFT_EVENT": {
        if (!state.active) return;
        state.draft = message.draft || null;
        renderOverlay();
        wakeOverlayAndScheduleFade();
        break;
      }

      case "SUBTITLE_FINAL_EVENT": {
        if (!state.active) return;
        state.draft = null;
        if (message.subtitle) {
          state.subtitles.push(message.subtitle);
          if (state.subtitles.length > 30) {
            state.subtitles.shift();
          }
        }
        renderOverlay();
        wakeOverlayAndScheduleFade();
        break;
      }

      case "TRANSCRIPT_CLEARED": {
        state.subtitles = [];
        state.draft = null;
        renderOverlay();
        wakeOverlayAndScheduleFade();
        break;
      }

      case "IFRAME_FULLSCREEN_UPDATE": {
        state.iframeFullscreenActive = Boolean(message.active);
        syncMountAndVisibility();
        break;
      }

      case "VIDEO_CONTROL_EXECUTE": {
        executeVideoActionLocally(message.action);
        break;
      }

      default:
        break;
    }
  });

  chrome.runtime.sendMessage({ type: "GET_STATE" }, (resp) => {
    if (chrome.runtime.lastError || !resp || !resp.ok || !resp.state) return;
    if (resp.state.isCapturing) {
      state.active = true;
      state.status = resp.state.status || state.status;
      state.subtitles = Array.isArray(resp.state.transcript)
        ? resp.state.transcript.slice(-20)
        : [];
      state.draft = resp.state.currentDraft || null;
      state.iframeFullscreenActive = Boolean(resp.state.iframeFullscreenActive);
      ensureDomCreated();
      loadPreferences();
      syncMountAndVisibility();
      renderOverlay();
      wakeOverlayAndScheduleFade();
    }
  });
})();
