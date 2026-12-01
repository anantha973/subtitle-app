/**
 * MV3 Offscreen Document Audio + WebSocket Pipeline (Phase 3)
 * - Captures tab audio via getUserMedia(chromeMediaSource: "tab")
 * - Routes audio back to audioCtx.destination so speakers remain audible
 * - Loads worklet.js via chrome.runtime.getURL("worklet.js") with RMS silence gate
 * - Streams 512-sample 16 kHz mono Int16 PCM over ws://127.0.0.1:8765/ws
 * - Sends live JSON config (stt_engine, mt_engine, glossary) on open & on update
 * - Auto-reconnects every 2 seconds if server restarts/goes offline
 */

const WS_URL = "ws://127.0.0.1:8765/ws";
const RECONNECT_DELAY_MS = 2000;

let mediaStream = null;
let audioCtx = null;
let sourceNode = null;
let workletNode = null;
let ws = null;
let reconnectTimer = null;
let keepaliveTimer = null;
let isStopping = false;
let isActive = false;

let currentConfig = {
  sttEngine: "parakeet",
  mtEngine: "opus",
  glossary: "",
  englishMode: "off",
};

function sendToBackground(payload) {
  try {
    chrome.runtime.sendMessage(payload).catch(() => {});
  } catch {
    // Ignore when background service worker is restarting
  }
}

function pushConfigOverSocket() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(
      JSON.stringify({
        type: "config",
        stt_engine: currentConfig.sttEngine || "parakeet",
        mt_engine: currentConfig.mtEngine || "opus",
        glossary: currentConfig.glossary || "",
        translate_en: currentConfig.englishMode !== "off",
      })
    );
  } catch {
    // Ignore send errors on closing socket
  }
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearKeepaliveTimer() {
  if (keepaliveTimer !== null) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function startKeepaliveTimer() {
  clearKeepaliveTimer();
  keepaliveTimer = setInterval(() => {
    if (isStopping || !isActive) return;
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: "ping" }));
      } catch {
        // ignore
      }
    }
  }, 15000);
}

function scheduleReconnect() {
  if (isStopping || !isActive) return;
  clearReconnectTimer();
  sendToBackground({
    type: "WS_STATUS",
    state: "offline",
    detail: "Server Offline — run python server.py (retrying every 2s)",
  });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!isStopping && isActive) {
      connectWebSocket();
    }
  }, RECONNECT_DELAY_MS);
}

function connectWebSocket() {
  if (isStopping || !isActive) return;
  clearReconnectTimer();

  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    } catch {
      // ignore close errors
    }
    ws = null;
  }

  try {
    const socket = new WebSocket(WS_URL);
    socket.binaryType = "arraybuffer";
    ws = socket;

    socket.onopen = () => {
      if (isStopping || ws !== socket) return;
      pushConfigOverSocket();
      sendToBackground({
        type: "WS_STATUS",
        state: "listening",
        detail: "Connected to 127.0.0.1:8765 · Listening",
        stt_engine: currentConfig.sttEngine,
        mt_engine: currentConfig.mtEngine,
      });
    };

    socket.onmessage = (event) => {
      if (isStopping || ws !== socket) return;
      if (typeof event.data !== "string") return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "status") {
          sendToBackground({
            type: "WS_STATUS",
            state: msg.state || "listening",
            detail: msg.detail || msg.state || "Listening",
            stt_engine: msg.stt_engine,
            mt_engine: msg.mt_engine,
          });
        } else if (msg.type === "subtitle_draft") {
          sendToBackground({
            type: "WS_SUBTITLE_DRAFT",
            de: msg.de || "",
            en: msg.en || "",
            latency_ms: Number(msg.latency_ms) || 0,
            stt_ms: Number(msg.stt_ms) || 0,
            mt_ms: Number(msg.mt_ms) || 0,
            queue_ms: Number(msg.queue_ms) || 0,
            mt_engine: msg.mt_engine,
          });
        } else if (msg.type === "subtitle") {
          sendToBackground({
            type: "WS_SUBTITLE",
            id: msg.id,
            de: msg.de || "",
            en: msg.en || "",
            latency_ms: Number(msg.latency_ms) || 0,
            stt_ms: Number(msg.stt_ms) || 0,
            mt_ms: Number(msg.mt_ms) || 0,
            queue_ms: Number(msg.queue_ms) || 0,
            stt_engine: msg.stt_engine,
            mt_engine: msg.mt_engine,
          });
        }
      } catch (err) {
        console.error("[Untertitel Offscreen] Failed to parse server JSON:", err);
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect
    };

    socket.onclose = () => {
      if (ws === socket) {
        ws = null;
      }
      if (!isStopping && isActive) {
        scheduleReconnect();
      }
    };
  } catch {
    scheduleReconnect();
  }
}

async function cleanupPipeline() {
  isStopping = true;
  isActive = false;
  clearReconnectTimer();
  clearKeepaliveTimer();

  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    } catch {
      // ignore
    }
    ws = null;
  }

  if (workletNode) {
    try {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
    } catch {
      // ignore
    }
    workletNode = null;
  }

  if (sourceNode) {
    try {
      sourceNode.disconnect();
    } catch {
      // ignore
    }
    sourceNode = null;
  }

  if (audioCtx) {
    try {
      await audioCtx.close();
    } catch {
      // ignore
    }
    audioCtx = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // ignore
      }
    });
    mediaStream = null;
  }
}

async function startCapture(streamId, config) {
  await cleanupPipeline();
  isStopping = false;

  if (config && typeof config === "object") {
    currentConfig = { ...currentConfig, ...config };
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  const ctx = new AudioContext();
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  // CRITICAL: Keep tab audio audible through speakers/headphones
  source.connect(ctx.destination);

  // CRITICAL: Load worklet.js via extension URL (MV3 CSP blocks Blob worklets)
  await ctx.audioWorklet.addModule(chrome.runtime.getURL("worklet.js"));

  const worklet = new AudioWorkletNode(ctx, "pcm16k-downsampler", {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    processorOptions: {
      targetSampleRate: 16000,
      chunkSamples: 512,
      rmsThreshold: 0.0025,
      hangChunks: 11,
    },
  });

  source.connect(worklet);

  worklet.port.onmessage = (event) => {
    if (!isActive || isStopping) return;
    if (ws && ws.readyState === WebSocket.OPEN && event.data instanceof ArrayBuffer) {
      ws.send(event.data);
    }
  };

  stream.getAudioTracks().forEach((track) => {
    track.addEventListener("ended", () => {
      if (!isStopping) {
        cleanupPipeline().finally(() => {
          sendToBackground({ type: "OFFSCREEN_STREAM_ENDED" });
        });
      }
    });
  });

  mediaStream = stream;
  audioCtx = ctx;
  sourceNode = source;
  workletNode = worklet;
  isActive = true;

  startKeepaliveTimer();
  connectWebSocket();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== "offscreen") {
    return false;
  }

  if (message.type === "OFFSCREEN_PING") {
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "OFFSCREEN_CONFIG") {
    if (message.config && typeof message.config === "object") {
      currentConfig = { ...currentConfig, ...message.config };
      pushConfigOverSocket();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "OFFSCREEN_START") {
    startCapture(message.streamId, message.config)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        cleanupPipeline().catch(() => {});
        sendResponse({ ok: false, error: err ? err.message : String(err) });
      });
    return true;
  }

  if (message.type === "OFFSCREEN_STOP") {
    cleanupPipeline()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});

sendToBackground({ type: "OFFSCREEN_READY" });
