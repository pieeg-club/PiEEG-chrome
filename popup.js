/**
 * PiEEG Chrome Extension — popup.js
 *
 * Checks if the PiEEG HTTP server is reachable via GET /api/info,
 * displays status, and provides quick links to the dashboard.
 */

const DEFAULT_HTTP_PORT = 1617;
const DEFAULT_WS_PORT   = 1616;
const CHECK_TIMEOUT_MS  = 2500;

// DOM refs
const dot          = document.getElementById('dot');
const statusLabel  = document.getElementById('statusLabel');
const statusMeta   = document.getElementById('statusMeta');
const openBtn      = document.getElementById('openBtn');
const openWsBtn    = document.getElementById('openWsBtn');
const wsPortLabel  = document.getElementById('wsPortLabel');
const refreshBtn   = document.getElementById('refreshBtn');
const portInput    = document.getElementById('portInput');
const saveBtn      = document.getElementById('saveBtn');

let currentPort = DEFAULT_HTTP_PORT;

// ── Status helpers ──────────────────────────────────────────────────────────

function setChecking() {
  dot.className = 'dot checking';
  statusLabel.className = 'status-label checking';
  statusLabel.textContent = 'Checking…';
  statusMeta.textContent = '';
  openBtn.disabled = false;
}

function setRunning(version, branch) {
  dot.className = 'dot running';
  statusLabel.className = 'status-label running';
  statusLabel.textContent = 'Running';
  const parts = [`v${version}`];
  if (branch && branch !== 'main' && branch !== 'HEAD') parts.push(`(${branch})`);
  statusMeta.textContent = `localhost:${currentPort}  ·  ${parts.join(' ')}`;
  openBtn.disabled = false;
}

function setOffline() {
  dot.className = 'dot offline';
  statusLabel.className = 'status-label offline';
  statusLabel.textContent = 'Offline';
  statusMeta.textContent = `Nothing found at localhost:${currentPort}`;
  openBtn.disabled = false;  // still allow clicking to open (will show browser error)
}

// ── Server check ────────────────────────────────────────────────────────────

async function checkServer(port) {
  const url = `http://localhost:${port}/api/info`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function refresh() {
  setChecking();
  const info = await checkServer(currentPort);
  if (info && typeof info.version === 'string') {
    setRunning(info.version, info.branch ?? null);
  } else {
    setOffline();
  }
}

// ── Init ────────────────────────────────────────────────────────────────────

async function init() {
  const stored = await chrome.storage.sync.get({ port: DEFAULT_HTTP_PORT });
  currentPort = Number(stored.port) || DEFAULT_HTTP_PORT;
  portInput.value = currentPort;
  wsPortLabel.textContent = String(currentPort - 1);  // WS = HTTP port - 1
  await refresh();
}

// ── Event listeners ─────────────────────────────────────────────────────────

openBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: `http://localhost:${currentPort}/` });
  window.close();
});

openWsBtn.addEventListener('click', () => {
  // Copy WS URL to clipboard — opening ws:// directly isn't useful in a tab
  const wsUrl = `ws://localhost:${currentPort - 1}`;
  navigator.clipboard.writeText(wsUrl).then(() => {
    const orig = openWsBtn.textContent;
    openWsBtn.textContent = 'Copied!';
    setTimeout(() => { openWsBtn.innerHTML = openWsBtn.innerHTML; }, 1500);
    // Restore original inner HTML after a tick
    const snapshot = openWsBtn.innerHTML;
    openWsBtn.textContent = 'Copied to clipboard';
    setTimeout(() => { openWsBtn.innerHTML = snapshot.replace('Copied to clipboard', orig); }, 1400);
  }).catch(() => {});
});

refreshBtn.addEventListener('click', refresh);

saveBtn.addEventListener('click', async () => {
  const val = parseInt(portInput.value, 10);
  if (!val || val < 1 || val > 65535) {
    portInput.style.borderColor = '#f85149';
    setTimeout(() => { portInput.style.borderColor = ''; }, 1500);
    return;
  }
  currentPort = val;
  wsPortLabel.textContent = String(val - 1);
  await chrome.storage.sync.set({ port: val });
  saveBtn.textContent = 'Saved ✓';
  setTimeout(() => { saveBtn.textContent = 'Save'; }, 1500);
  await refresh();
});

portInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveBtn.click();
});

// ── Start ────────────────────────────────────────────────────────────────────

init();
