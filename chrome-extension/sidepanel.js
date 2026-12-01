/**
 * Untertitel Studio — Chrome Side Panel Running Transcript Controller
 * - Displays only finalized `subtitle` entries (never appends `subtitle_draft`)
 * - Shows timestamp, German line, English line, and latency badge
 * - Supports Copy Transcript and Clear
 */

const logListEl = document.getElementById("logList");
const lineCountEl = document.getElementById("lineCount");
const statusDotEl = document.getElementById("statusDot");
const statusTextEl = document.getElementById("statusText");
const copyBtn = document.getElementById("copyBtn");
const clearBtn = document.getElementById("clearBtn");

let transcript = [];

function updateStatus(status) {
  const st = (status && status.state) || "idle";
  const detail = (status && status.detail) || "Idle";
  statusDotEl.className = `dot ${st}`;
  statusTextEl.textContent = detail;
}

function createRowElement(item) {
  const row = document.createElement("article");
  row.className = "row";

  const meta = document.createElement("div");
  meta.className = "row-meta";

  const timeEl = document.createElement("span");
  timeEl.textContent = item.time || "--:--:--";

  const latencyEl = document.createElement("span");
  latencyEl.className = "latency-badge";
  const mtSkipped = item.mt_engine === "off" || (!item.en && !item.mt_ms);
  const hasBreakdown = typeof item.stt_ms === "number" && item.stt_ms > 0;
  if (hasBreakdown && mtSkipped) {
    latencyEl.textContent = `${item.latency_ms ?? 0} ms (STT ${item.stt_ms} · MT off)`;
  } else if (hasBreakdown) {
    latencyEl.textContent = `${item.latency_ms ?? 0} ms (STT ${item.stt_ms} + MT ${item.mt_ms ?? 0})`;
  } else {
    latencyEl.textContent = `${item.latency_ms ?? 0} ms`;
  }
  if (typeof item.queue_ms === "number") {
    latencyEl.title = `Queue wait: ${item.queue_ms} ms`;
  }

  meta.append(timeEl, latencyEl);

  const deEl = document.createElement("p");
  deEl.className = "line-de";
  deEl.textContent = item.de || "";

  row.append(meta, deEl);

  if (item.en) {
    const enEl = document.createElement("p");
    enEl.className = "line-en";
    enEl.textContent = item.en;
    row.appendChild(enEl);
  }

  return row;
}

function renderAll() {
  const count = transcript.length;
  lineCountEl.textContent = `${count} ${count === 1 ? "line" : "lines"}`;
  copyBtn.disabled = count === 0;
  clearBtn.disabled = count === 0;

  logListEl.textContent = "";
  if (count === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const strong = document.createElement("strong");
    strong.textContent = "No finalized subtitles yet";
    empty.appendChild(strong);
    empty.appendChild(
      document.createTextNode(
        "Click the extension icon and start subtitles on a German video tab. Finalized utterances will appear here with timestamps and latency."
      )
    );
    logListEl.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  transcript.forEach((item) => fragment.appendChild(createRowElement(item)));
  logListEl.appendChild(fragment);
  logListEl.scrollTop = logListEl.scrollHeight;
}

function appendEntry(item) {
  const nearBottom =
    logListEl.scrollHeight - logListEl.scrollTop - logListEl.clientHeight < 90;

  if (transcript.length === 0) {
    logListEl.textContent = "";
  }
  transcript.push(item);

  const count = transcript.length;
  lineCountEl.textContent = `${count} ${count === 1 ? "line" : "lines"}`;
  copyBtn.disabled = false;
  clearBtn.disabled = false;

  logListEl.appendChild(createRowElement(item));
  if (nearBottom) {
    logListEl.scrollTop = logListEl.scrollHeight;
  }
}

copyBtn.addEventListener("click", async () => {
  if (transcript.length === 0) return;
  const formatted = transcript
    .map((s) =>
      s.en
        ? `[${s.time}] DE: ${s.de}\n           EN: ${s.en} (${s.latency_ms} ms)`
        : `[${s.time}] DE: ${s.de} (${s.latency_ms} ms)`
    )
    .join("\n\n");
  try {
    await navigator.clipboard.writeText(formatted);
    copyBtn.textContent = "Copied";
    setTimeout(() => {
      copyBtn.textContent = "Copy Transcript";
    }, 1400);
  } catch {
    copyBtn.textContent = "Copy Failed";
    setTimeout(() => {
      copyBtn.textContent = "Copy Transcript";
    }, 1400);
  }
});

clearBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CLEAR_TRANSCRIPT" }, () => {
    transcript = [];
    renderAll();
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message) return;

  if (message.type === "STATE_UPDATE" && message.state) {
    updateStatus(message.state.status);
    transcript = Array.isArray(message.state.transcript)
      ? message.state.transcript.slice()
      : [];
    renderAll();
  } else if (message.type === "STATUS_EVENT" && message.status) {
    updateStatus(message.status);
  } else if (message.type === "SUBTITLE_FINAL_EVENT" && message.subtitle) {
    // Only finalized subtitles enter the transcript log (subtitle_draft is intentionally ignored)
    appendEntry(message.subtitle);
  }
});

// Hydrate running transcript and status when Side Panel opens
chrome.runtime.sendMessage({ type: "GET_STATE" }, (resp) => {
  if (chrome.runtime.lastError || !resp || !resp.ok || !resp.state) return;
  updateStatus(resp.state.status);
  transcript = Array.isArray(resp.state.transcript)
    ? resp.state.transcript.slice()
    : [];
  renderAll();
});
