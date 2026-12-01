/**
 * Untertitel Studio — Phase 3.5 Airy Cinema Frosted Subtitle Overlay
 * - Detached floating hover control bar (0px dead vertical space inside tile at rest)
 * - Consistent width + smooth measured height transitions (zero jerky snaps)
 * - Zero distracting status dots/text on video tile (alerts ONLY if server goes offline)
 * - Numeric font size stepper (− 22 +)
 * - Single 3-state English toggle (Off -> Blur -> On, default Off) synced to server.py
 * - Input-safe keyboard shortcuts: Alt+H (hide), Alt+E (English mode), Alt+± (font size)
 * - Fullscreen cross-origin iframe handoff + chrome.storage.local persistence
 */
(() => {
  if (window.__untertitelExtLoaded) {
    return;
  }
  window.__untertitelExtLoaded = true;

  const PREFS_STORAGE_KEY = "untertitelOverlayPrefs";
  const CONFIG_STORAGE_KEY = "untertitelEngineConfig";
  const IS_TOP_FRAME = window === window.top;
  const IDLE_FADE_MS = 7000;
  const VALID_EN_MODES = ["off", "blur", "on"];

  const DEFAULT_PREFS = {
    fontSize: 22,
    showLast3: false,
    englishMode: "off", // "off" | "blur" | "on"
    autoFade: true,
    position: null,
  };

  const state = {
    active: false,
    hidden: false,
    iframeFullscreenActive: false,
    status: { state: "listening", detail: "" },
    subtitles: [],
    draft: null,
    prefs: { ...DEFAULT_PREFS },
    dragMoved: false,
    hovered: false,
    heightInitialized: false,
  };

  let rootEl = null;
  let dockEl = null;
  let cardEl = null;
  let heightClipEl = null;
  let linesEl = null;
  let fontSizeValEl = null;
  let enModeBtn = null;
  let last3Btn = null;
  let fadeBtn = null;
  let playPauseBtn = null;
  let restoreBtn = null;
  let fadeTimer = null;
  let dockPeekTimer = null;

  function isContextValid() {
    try {
      return Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function safeSendMessage(payload, callback) {
    if (!isContextValid()) {
      destroyOverlayDom();
      return;
    }
    try {
      if (typeof callback === "function") {
        chrome.runtime.sendMessage(payload, (resp) => {
          if (chrome.runtime.lastError) return;
          callback(resp);
        });
      } else {
        const res = chrome.runtime.sendMessage(payload);
        if (res && typeof res.catch === "function") {
          res.catch(() => {});
        }
      }
    } catch {
      destroyOverlayDom();
    }
  }

  function safeStorageGet(keys, callback) {
    if (!isContextValid()) return;
    try {
      chrome.storage.local.get(keys, (result) => {
        if (chrome.runtime.lastError) return;
        callback(result);
      });
    } catch {
      // ignore if extension context invalidated
    }
  }

  function safeStorageSet(obj) {
    if (!isContextValid()) return;
    try {
      const res = chrome.storage.local.set(obj);
      if (res && typeof res.catch === "function") {
        res.catch(() => {});
      }
    } catch {
      // ignore if extension context invalidated
    }
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function normalizeEnglishMode(mode) {
    return VALID_EN_MODES.includes(mode) ? mode : "off";
  }

  function nextEnglishMode(current) {
    const idx = VALID_EN_MODES.indexOf(normalizeEnglishMode(current));
    return VALID_EN_MODES[(idx + 1) % VALID_EN_MODES.length];
  }

  function clearFadeTimer() {
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
  }

  function peekDockBriefly(ms = 1350) {
    if (!rootEl) return;
    rootEl.classList.add("ut-dock-peek");
    if (dockPeekTimer !== null) {
      clearTimeout(dockPeekTimer);
    }
    dockPeekTimer = setTimeout(() => {
      dockPeekTimer = null;
      if (rootEl) {
        rootEl.classList.remove("ut-dock-peek");
      }
    }, ms);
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
      if (
        rootEl &&
        state.active &&
        !state.hidden &&
        state.prefs.autoFade &&
        !state.hovered &&
        !state.draft
      ) {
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
    if (!fsEl || fsEl.tagName === "IFRAME" || fsEl.tagName === "VIDEO" || fsEl.shadowRoot) {
      return null;
    }
    return fsEl;
  }

  function needsTopLayerPopover() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    return Boolean(fsEl && (fsEl.tagName === "VIDEO" || fsEl.shadowRoot));
  }

  function syncPopoverMode(el, usePopover, forceRepromote = false) {
    if (!el) return;
    if (!usePopover) {
      dismissPopover(el);
      if (el.hasAttribute("popover")) {
        el.removeAttribute("popover");
      }
      return;
    }
    if (el.getAttribute("popover") !== "manual") {
      el.setAttribute("popover", "manual");
    }
    promotePopover(el, forceRepromote);
  }

  function promotePopover(el, forceRepromote = false) {
    if (!el || typeof el.showPopover !== "function") return;
    try {
      const isOpen = el.matches(":popover-open");
      if (isOpen && forceRepromote) {
        el.hidePopover();
        el.showPopover();
      } else if (!isOpen) {
        el.showPopover();
      }
    } catch {
      // Fallback safely to fixed z-index positioning if Popover API is unavailable
    }
  }

  function dismissPopover(el) {
    if (!el || typeof el.hidePopover !== "function") return;
    try {
      if (el.matches(":popover-open")) {
        el.hidePopover();
      }
    } catch {
      // ignore
    }
  }

  function cleanupStaleDom() {
    document.querySelectorAll("#ut-ext-root, #ut-ext-restore").forEach((el) => {
      dismissPopover(el);
      if (el.parentNode) {
        el.parentNode.removeChild(el);
      }
    });
  }

  function destroyOverlayDom() {
    clearFadeTimer();
    if (dockPeekTimer !== null) {
      clearTimeout(dockPeekTimer);
      dockPeekTimer = null;
    }
    state.heightInitialized = false;
    cleanupStaleDom();
    rootEl = null;
    dockEl = null;
    cardEl = null;
    heightClipEl = null;
    linesEl = null;
    fontSizeValEl = null;
    enModeBtn = null;
    last3Btn = null;
    fadeBtn = null;
    playPauseBtn = null;
    restoreBtn = null;
  }

  function shouldShowInThisFrame() {
    if (!state.active) return false;
    if (isNonIframeFullscreen()) return true;
    return IS_TOP_FRAME && !state.iframeFullscreenActive;
  }

  function syncDockPlacement() {
    if (!rootEl) return;
    const rect = rootEl.getBoundingClientRect();
    rootEl.classList.toggle("ut-dock-below", rect.top < 54);
  }

  function syncSmoothHeight(instant = false) {
    if (!heightClipEl || !linesEl) return;
    const targetH = Math.ceil(linesEl.scrollHeight);
    if (targetH <= 0) return;

    if (instant || !state.heightInitialized) {
      const prevTransition = heightClipEl.style.transition;
      heightClipEl.style.transition = "none";
      heightClipEl.style.height = `${targetH}px`;
      // Force layout commit so subsequent transitions animate cleanly
      void heightClipEl.offsetHeight;
      heightClipEl.style.transition = prevTransition;
      state.heightInitialized = true;
    } else {
      heightClipEl.style.height = `${targetH}px`;
    }
    syncDockPlacement();
  }

  function loadPreferences() {
    safeStorageGet([PREFS_STORAGE_KEY, CONFIG_STORAGE_KEY], (result) => {
      const saved = result && result[PREFS_STORAGE_KEY];
      const cfg = result && result[CONFIG_STORAGE_KEY];

      let resolvedEnMode = DEFAULT_PREFS.englishMode;
      if (cfg && VALID_EN_MODES.includes(cfg.englishMode)) {
        resolvedEnMode = cfg.englishMode;
      } else if (saved && VALID_EN_MODES.includes(saved.englishMode)) {
        resolvedEnMode = saved.englishMode;
      }

      if (saved && typeof saved === "object") {
        state.prefs = {
          fontSize:
            typeof saved.fontSize === "number"
              ? clamp(saved.fontSize, 14, 40)
              : DEFAULT_PREFS.fontSize,
          showLast3: Boolean(saved.showLast3),
          englishMode: resolvedEnMode,
          autoFade:
            typeof saved.autoFade === "boolean" ? saved.autoFade : DEFAULT_PREFS.autoFade,
          position:
            saved.position &&
            typeof saved.position.leftPx === "number" &&
            typeof saved.position.topPx === "number"
              ? saved.position
              : null,
        };
      } else {
        state.prefs = { ...DEFAULT_PREFS, englishMode: resolvedEnMode };
      }

      applyPosition();
      renderOverlay(true);
      wakeOverlayAndScheduleFade();
    });
  }

  function savePreferences(partial, syncConfigToServer = false) {
    const prevEnMode = state.prefs.englishMode;
    state.prefs = {
      ...state.prefs,
      ...partial,
      englishMode: normalizeEnglishMode(
        partial.englishMode !== undefined ? partial.englishMode : state.prefs.englishMode
      ),
    };
    safeStorageSet({ [PREFS_STORAGE_KEY]: state.prefs });

    if (syncConfigToServer || state.prefs.englishMode !== prevEnMode) {
      safeSendMessage({
        type: "UPDATE_CONFIG",
        config: { englishMode: state.prefs.englishMode },
      });
    }

    applyPosition();
    renderOverlay(false);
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
      safeSendMessage({ type: "VIDEO_CONTROL_REQUEST", action });
    }
  }

  function updatePlayPauseLabel(video) {
    if (!playPauseBtn) return;
    const target = video || findPrimaryVideo();
    if (!target) {
      playPauseBtn.textContent = "Play";
      return;
    }
    playPauseBtn.textContent = target.paused ? "Play" : "Pause";
  }

  function applyPosition() {
    if (!rootEl) return;
    const pos = state.prefs.position;
    if (pos && typeof pos.leftPx === "number" && typeof pos.topPx === "number") {
      const maxLeft = Math.max(12, window.innerWidth - rootEl.offsetWidth - 12);
      const maxTop = Math.max(12, window.innerHeight - Math.max(64, rootEl.offsetHeight) - 12);
      rootEl.classList.add("ut-custom-pos");
      rootEl.style.left = `${clamp(pos.leftPx, 12, maxLeft)}px`;
      rootEl.style.top = `${clamp(pos.topPx, 12, maxTop)}px`;
      rootEl.style.bottom = "auto";
      rootEl.style.transform = "none";
    } else {
      rootEl.classList.remove("ut-custom-pos");
      rootEl.style.left = "50%";
      rootEl.style.top = "";
      rootEl.style.bottom = "";
      rootEl.style.transform = "";
    }
    syncDockPlacement();
  }

  function createGripSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "10");
    svg.setAttribute("height", "12");
    svg.setAttribute("viewBox", "0 0 10 12");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("aria-hidden", "true");
    const coords = [
      [2.5, 2],
      [7.5, 2],
      [2.5, 6],
      [7.5, 6],
      [2.5, 10],
      [7.5, 10],
    ];
    coords.forEach(([cx, cy]) => {
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", String(cx));
      c.setAttribute("cy", String(cy));
      c.setAttribute("r", "1.15");
      svg.appendChild(c);
    });
    return svg;
  }

  function ensureDomCreated() {
    if (rootEl && document.contains(rootEl)) return;
    cleanupStaleDom();

    rootEl = document.createElement("div");
    rootEl.id = "ut-ext-root";
    rootEl.className = "ut-invisible";

    const setHovered = (hovered) => {
      if (state.hovered === hovered) return;
      state.hovered = hovered;
      if (rootEl) {
        rootEl.classList.toggle("ut-hovered", hovered);
      }
      wakeOverlayAndScheduleFade();
    };

    rootEl.addEventListener("mouseenter", () => setHovered(true));
    rootEl.addEventListener("pointermove", () => {
      if (!state.hovered) setHovered(true);
    });
    rootEl.addEventListener("mouseleave", () => setHovered(false));

    // Detached Floating Hover Dock (sits ABOVE tile; occupies 0px inside tile at rest)
    dockEl = document.createElement("div");
    dockEl.className = "ut-dock";

    const gripEl = document.createElement("div");
    gripEl.className = "ut-grip";
    gripEl.title = "Drag to reposition subtitles";
    gripEl.appendChild(createGripSvg());

    const makeSep = () => {
      const s = document.createElement("span");
      s.className = "ut-sep";
      s.setAttribute("aria-hidden", "true");
      return s;
    };

    // Numeric Font Size Stepper: [ −  22  + ]
    const stepper = document.createElement("div");
    stepper.className = "ut-stepper";
    stepper.title = "Font size (Alt+− / Alt++)";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "ut-step-btn";
    minusBtn.textContent = "−";
    minusBtn.setAttribute("aria-label", "Decrease font size");
    minusBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      savePreferences({ fontSize: clamp(state.prefs.fontSize - 2, 14, 40) });
    });

    fontSizeValEl = document.createElement("span");
    fontSizeValEl.className = "ut-step-val";
    fontSizeValEl.textContent = String(state.prefs.fontSize);

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "ut-step-btn";
    plusBtn.textContent = "+";
    plusBtn.setAttribute("aria-label", "Increase font size");
    plusBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      savePreferences({ fontSize: clamp(state.prefs.fontSize + 2, 14, 40) });
    });

    stepper.append(minusBtn, fontSizeValEl, plusBtn);

    const makeBtn = (label, title, extraClass, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = extraClass ? `ut-btn ${extraClass}` : "ut-btn";
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onClick();
      });
      return btn;
    };

    enModeBtn = makeBtn(
      "EN: Off",
      "Cycle English translation: Off (skipped on server) → Blur → On (Alt+E)",
      "ut-en-btn",
      () => {
        savePreferences({ englishMode: nextEnglishMode(state.prefs.englishMode) }, true);
      }
    );

    last3Btn = makeBtn("Last 3", "Show last 3 finalized lines", "", () => {
      savePreferences({ showLast3: !state.prefs.showLast3 });
    });

    fadeBtn = makeBtn("Fade", "Auto-fade after 7s of silence", "", () => {
      savePreferences({ autoFade: !state.prefs.autoFade });
    });

    const centerBtn = makeBtn(
      "Center",
      "Reset tile position to bottom-center (Alt+R)",
      "",
      () => {
        savePreferences({ position: null });
      }
    );

    const rewindBtn = makeBtn("-3s", "Rewind video 3 seconds", "", () => {
      requestVideoAction("rewind3");
    });

    playPauseBtn = makeBtn("Pause", "Toggle video Play/Pause", "ut-play-btn", () => {
      requestVideoAction("toggle_play");
    });

    const hideBtn = makeBtn("Hide", "Hide subtitle bar temporarily (Alt+H)", "", () => {
      state.hidden = true;
      clearFadeTimer();
      syncMountAndVisibility();
    });

    const stopBtn = makeBtn(
      "Stop",
      "Stop capture & kill subtitle bar (transcript stays in Side Panel)",
      "ut-stop-btn",
      () => {
        state.active = false;
        state.hidden = false;
        state.draft = null;
        safeSendMessage({ type: "STOP_CAPTURE" });
        destroyOverlayDom();
      }
    );

    dockEl.append(
      gripEl,
      makeSep(),
      stepper,
      enModeBtn,
      last3Btn,
      fadeBtn,
      centerBtn,
      makeSep(),
      rewindBtn,
      playPauseBtn,
      hideBtn,
      stopBtn
    );

    // Sleek Airy Translucent Subtitle Tile (Zero dead header space!)
    cardEl = document.createElement("div");
    cardEl.className = "ut-card";

    heightClipEl = document.createElement("div");
    heightClipEl.className = "ut-height-clip";

    linesEl = document.createElement("div");
    linesEl.className = "ut-lines";

    heightClipEl.appendChild(linesEl);
    cardEl.appendChild(heightClipEl);
    rootEl.append(dockEl, cardEl);

    restoreBtn = document.createElement("button");
    restoreBtn.id = "ut-ext-restore";
    restoreBtn.type = "button";
    restoreBtn.className = "ut-invisible";
    restoreBtn.textContent = "Show Subtitles";
    restoreBtn.title = "Restore subtitle overlay (Alt+H)";
    restoreBtn.addEventListener("click", () => {
      state.hidden = false;
      syncMountAndVisibility();
      wakeOverlayAndScheduleFade();
    });

    // Pointer-capture dragging on either the floating grip or card background
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;
    let activeDragTarget = null;

    const beginDrag = (ev) => {
      if (ev.button !== 0) return;
      if (ev.target && ev.target.closest("button")) return;
      ev.stopPropagation();

      const rect = rootEl.getBoundingClientRect();
      dragging = true;
      state.dragMoved = false;
      startX = ev.clientX;
      startY = ev.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      activeDragTarget = ev.currentTarget;
      wakeOverlayAndScheduleFade();

      try {
        activeDragTarget.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    };

    const moveDrag = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!state.dragMoved && Math.hypot(dx, dy) < 4) {
        return;
      }
      state.dragMoved = true;
      rootEl.classList.add("ut-dragging");

      const maxLeft = Math.max(12, window.innerWidth - rootEl.offsetWidth - 12);
      const maxTop = Math.max(12, window.innerHeight - rootEl.offsetHeight - 12);
      const nextLeft = clamp(originLeft + dx, 12, maxLeft);
      const nextTop = clamp(originTop + dy, 12, maxTop);

      rootEl.classList.add("ut-custom-pos");
      rootEl.style.left = `${nextLeft}px`;
      rootEl.style.top = `${nextTop}px`;
      syncDockPlacement();
    };

    const finishDrag = (ev) => {
      if (!dragging) return;
      dragging = false;
      rootEl.classList.remove("ut-dragging");
      if (activeDragTarget) {
        try {
          activeDragTarget.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        activeDragTarget = null;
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

    [cardEl, dockEl].forEach((el) => {
      el.addEventListener("mousedown", (ev) => {
        if (ev.button === 0) ev.stopPropagation();
      });
      el.addEventListener("pointerdown", beginDrag);
      el.addEventListener("pointermove", moveDrag);
      el.addEventListener("pointerup", finishDrag);
      el.addEventListener("pointercancel", finishDrag);
    });
  }

  function syncMountAndVisibility(forceRepromote = false) {
    if (!state.active) {
      destroyOverlayDom();
      return;
    }

    ensureDomCreated();

    const fsMount = getFullscreenMountElement();
    const usePopover = needsTopLayerPopover();
    const mountParent = fsMount || document.documentElement || document.body;
    let moved = false;
    if (mountParent && rootEl.parentNode !== mountParent) {
      dismissPopover(rootEl);
      mountParent.appendChild(rootEl);
      moved = true;
    }
    if (mountParent && restoreBtn.parentNode !== mountParent) {
      dismissPopover(restoreBtn);
      mountParent.appendChild(restoreBtn);
      moved = true;
    }

    const visibleHere = shouldShowInThisFrame();
    if (!visibleHere) {
      syncPopoverMode(rootEl, false);
      syncPopoverMode(restoreBtn, false);
      rootEl.classList.add("ut-invisible");
      restoreBtn.classList.add("ut-invisible");
      return;
    }

    if (state.hidden) {
      syncPopoverMode(rootEl, false);
      rootEl.classList.add("ut-invisible");
      restoreBtn.classList.remove("ut-invisible");
      syncPopoverMode(restoreBtn, usePopover, forceRepromote || moved);
    } else {
      syncPopoverMode(restoreBtn, false);
      rootEl.classList.remove("ut-invisible");
      restoreBtn.classList.add("ut-invisible");
      syncPopoverMode(rootEl, usePopover, forceRepromote || moved);
      applyPosition();
      syncSmoothHeight(true);
    }
  }

  function updateDockControls() {
    if (!enModeBtn) return;
    fontSizeValEl.textContent = String(state.prefs.fontSize);

    const mode = normalizeEnglishMode(state.prefs.englishMode);
    enModeBtn.classList.remove("ut-en-blur", "ut-en-on");
    if (mode === "blur") {
      enModeBtn.textContent = "EN: Blur";
      enModeBtn.classList.add("ut-en-blur");
    } else if (mode === "on") {
      enModeBtn.textContent = "EN: On";
      enModeBtn.classList.add("ut-en-on");
    } else {
      enModeBtn.textContent = "EN: Off";
    }

    last3Btn.classList.toggle("ut-active", state.prefs.showLast3);
    fadeBtn.classList.toggle("ut-active", state.prefs.autoFade);
    updatePlayPauseLabel();
  }

  function renderOverlay(instantHeight = false) {
    if (!rootEl || !linesEl) return;

    updateDockControls();

    const st = state.status.state || "listening";
    const enMode = normalizeEnglishMode(state.prefs.englishMode);
    const showEnglish = enMode !== "off";
    const blurEnglish = enMode === "blur";

    const deSize = state.prefs.fontSize;
    const enSize = Math.max(12, Math.round(deSize * 0.74));
    const finalizedVisible = state.prefs.showLast3
      ? state.subtitles.slice(-3)
      : state.subtitles.slice(-1);

    const hasDraft = Boolean(state.draft && state.draft.de);
    linesEl.textContent = "";

    // Offline-only alert on video tile (zero green/orange telemetry lights!)
    if (st === "offline") {
      const offlineEl = document.createElement("div");
      offlineEl.className = "ut-offline-banner";
      const dot = document.createElement("span");
      dot.className = "ut-offline-dot";
      const msg = document.createElement("span");
      msg.textContent = "Server offline — run python server.py (retrying)";
      offlineEl.append(dot, msg);
      linesEl.appendChild(offlineEl);
    }

    if (finalizedVisible.length === 0 && !hasDraft) {
      if (st !== "offline") {
        const emptyEl = document.createElement("p");
        emptyEl.className = "ut-empty";
        emptyEl.textContent = "Listening for German speech...";
        linesEl.appendChild(emptyEl);
      }
      syncSmoothHeight(instantHeight);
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
      entryEl.appendChild(deEl);

      // Only render English line (and occupy vertical space) when English is Blur or On
      if (showEnglish && item.en) {
        const enEl = document.createElement("p");
        enEl.className = `ut-en${blurEnglish ? " ut-blurred" : ""}`;
        enEl.style.fontSize = `${isLatest ? enSize : Math.max(11, enSize - 3)}px`;
        if (blurEnglish) {
          enEl.title = "Hover to reveal English translation";
        }
        enEl.textContent = item.en;
        entryEl.appendChild(enEl);
      }

      linesEl.appendChild(entryEl);
    });

    if (hasDraft) {
      const draftBox = document.createElement("div");
      draftBox.className =
        finalizedVisible.length > 0 ? "ut-draft" : "ut-draft ut-draft-solo";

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

      if (showEnglish && state.draft.en) {
        const draftEn = document.createElement("p");
        draftEn.className = `ut-draft-en${blurEnglish ? " ut-blurred" : ""}`;
        draftEn.style.fontSize = `${Math.max(12, enSize - 1)}px`;
        if (blurEnglish) {
          draftEn.title = "Hover to reveal English translation";
        }
        draftEn.textContent = state.draft.en;
        draftBox.appendChild(draftEn);
      }

      linesEl.appendChild(draftBox);
    }

    syncSmoothHeight(instantHeight);
  }

  // Input-safe watching shortcuts (macOS Option-key safe via ev.code)
  function isEditableTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return Boolean(target.isContentEditable);
  }

  document.addEventListener("keydown", (ev) => {
    if (!state.active || !shouldShowInThisFrame()) return;
    if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (isEditableTarget(ev.target)) return;

    if (ev.code === "KeyH") {
      ev.preventDefault();
      state.hidden = !state.hidden;
      if (state.hidden) {
        clearFadeTimer();
      }
      syncMountAndVisibility();
      if (!state.hidden) {
        wakeOverlayAndScheduleFade();
        peekDockBriefly(1100);
      }
    } else if (ev.code === "KeyE") {
      ev.preventDefault();
      if (state.hidden) {
        state.hidden = false;
        syncMountAndVisibility();
      }
      savePreferences({ englishMode: nextEnglishMode(state.prefs.englishMode) }, true);
      peekDockBriefly(1350);
    } else if (ev.code === "Equal" || ev.code === "NumpadAdd") {
      ev.preventDefault();
      if (state.hidden) {
        state.hidden = false;
        syncMountAndVisibility();
      }
      savePreferences({ fontSize: clamp(state.prefs.fontSize + 2, 14, 40) });
      peekDockBriefly(1200);
    } else if (ev.code === "Minus" || ev.code === "NumpadSubtract") {
      ev.preventDefault();
      if (state.hidden) {
        state.hidden = false;
        syncMountAndVisibility();
      }
      savePreferences({ fontSize: clamp(state.prefs.fontSize - 2, 14, 40) });
      peekDockBriefly(1200);
    } else if (ev.code === "KeyR") {
      ev.preventDefault();
      if (state.hidden) {
        state.hidden = false;
        syncMountAndVisibility();
      }
      savePreferences({ position: null });
      peekDockBriefly(1200);
    }
  });

  function handleFullscreenChange() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const activeNonIframe = isNonIframeFullscreen();
    if (!IS_TOP_FRAME) {
      safeSendMessage({ type: "FULLSCREEN_STATE", active: activeNonIframe });
    } else if (fsEl && fsEl.tagName === "IFRAME" && state.active) {
      safeSendMessage({ type: "ENSURE_TAB_INJECTED" });
    }
    syncMountAndVisibility(true);
    if (state.active && !state.hidden) {
      wakeOverlayAndScheduleFade();
    }
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
  window.addEventListener("resize", () => {
    if (state.active && !state.hidden) {
      applyPosition();
      syncSmoothHeight(true);
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    let updated = false;
    if (changes[PREFS_STORAGE_KEY] && changes[PREFS_STORAGE_KEY].newValue) {
      const next = changes[PREFS_STORAGE_KEY].newValue;
      state.prefs = {
        ...DEFAULT_PREFS,
        ...next,
        englishMode: normalizeEnglishMode(next.englishMode ?? state.prefs.englishMode),
      };
      updated = true;
    }
    if (changes[CONFIG_STORAGE_KEY] && changes[CONFIG_STORAGE_KEY].newValue) {
      const nextCfg = changes[CONFIG_STORAGE_KEY].newValue;
      if (VALID_EN_MODES.includes(nextCfg.englishMode)) {
        state.prefs.englishMode = nextCfg.englishMode;
        updated = true;
      }
    }
    if (updated) {
      applyPosition();
      renderOverlay(false);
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
        state.status = snap.status || { state: "listening", detail: "" };
        state.subtitles = Array.isArray(snap.transcript) ? snap.transcript.slice(-20) : [];
        state.draft = snap.currentDraft || null;
        state.iframeFullscreenActive = Boolean(snap.iframeFullscreenActive);
        if (snap.config && VALID_EN_MODES.includes(snap.config.englishMode)) {
          state.prefs.englishMode = snap.config.englishMode;
        }
        ensureDomCreated();
        loadPreferences();
        if (!IS_TOP_FRAME && isNonIframeFullscreen()) {
          safeSendMessage({ type: "FULLSCREEN_STATE", active: true });
        }
        syncMountAndVisibility(true);
        renderOverlay(true);
        wakeOverlayAndScheduleFade();
        break;
      }

      case "OVERLAY_REMOVE": {
        state.active = false;
        state.hidden = false;
        state.draft = null;
        destroyOverlayDom();
        break;
      }

      case "CONFIG_EVENT": {
        if (!state.active || !message.config) return;
        if (VALID_EN_MODES.includes(message.config.englishMode)) {
          state.prefs.englishMode = message.config.englishMode;
          safeStorageSet({ [PREFS_STORAGE_KEY]: state.prefs });
          renderOverlay(false);
          wakeOverlayAndScheduleFade();
        }
        break;
      }

      case "STATUS_EVENT": {
        if (!state.active) return;
        const prevState = state.status.state;
        state.status = message.status || state.status;
        // Only re-render tile when entering/leaving offline state (zero telemetry flicker!)
        if (prevState === "offline" || state.status.state === "offline") {
          renderOverlay(false);
          wakeOverlayAndScheduleFade();
        }
        break;
      }

      case "SUBTITLE_DRAFT_EVENT": {
        if (!state.active) return;
        state.draft = message.draft || null;
        renderOverlay(false);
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
        renderOverlay(false);
        wakeOverlayAndScheduleFade();
        break;
      }

      case "TRANSCRIPT_CLEARED": {
        state.subtitles = [];
        state.draft = null;
        renderOverlay(false);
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

  safeSendMessage({ type: "GET_STATE" }, (resp) => {
    if (!resp || !resp.ok || !resp.state) return;
    if (resp.state.isCapturing) {
      state.active = true;
      state.status = resp.state.status || state.status;
      state.subtitles = Array.isArray(resp.state.transcript)
        ? resp.state.transcript.slice(-20)
        : [];
      state.draft = resp.state.currentDraft || null;
      state.iframeFullscreenActive = Boolean(resp.state.iframeFullscreenActive);
      if (resp.state.config && VALID_EN_MODES.includes(resp.state.config.englishMode)) {
        state.prefs.englishMode = resp.state.config.englishMode;
      }
      ensureDomCreated();
      loadPreferences();
      if (!IS_TOP_FRAME && isNonIframeFullscreen()) {
        safeSendMessage({ type: "FULLSCREEN_STATE", active: true });
      }
      syncMountAndVisibility(true);
      renderOverlay(true);
      wakeOverlayAndScheduleFade();
    }
  });
})();
