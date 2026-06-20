/**
 * PiEEG Chrome Extension — popup.js
 *
 * Checks if the PiEEG HTTP server is reachable via GET /api/info,
 * displays status, and provides quick links to the dashboard.
 */

import {
  REPO_URL,
  fetchLatestVersion,
  currentVersion,
  isNewer,
  isGitCheckout,
} from './update.js';

const DEFAULT_HTTP_PORT   = 1617;
const DEFAULT_WS_PORT     = 1616;
const CHECK_TIMEOUT_MS    = 2500;
const SPECTRUM_POLL_MS    = 800;   // poll /api/spectrum at ~1.25 Hz

// DOM refs
const dot            = document.getElementById('dot');
const statusLabel    = document.getElementById('statusLabel');
const statusMeta     = document.getElementById('statusMeta');
const openBtn        = document.getElementById('openBtn');
const openWsBtn      = document.getElementById('openWsBtn');
const wsPortLabel    = document.getElementById('wsPortLabel');
const refreshBtn     = document.getElementById('refreshBtn');
const portInput      = document.getElementById('portInput');
const saveBtn        = document.getElementById('saveBtn');
const spectrumPanel  = document.getElementById('spectrumPanel');
const overlayRow     = document.getElementById('overlayRow');

// Update banner refs
const updatePanel     = document.getElementById('updatePanel');
const updateVer       = document.getElementById('updateVer');
const updateHint      = document.getElementById('updateHint');
const updateCopyBtn   = document.getElementById('updateCopyBtn');
const updateReloadBtn = document.getElementById('updateReloadBtn');

const BAND_FILLS = {
  Delta: document.getElementById('specDelta'),
  Theta: document.getElementById('specTheta'),
  Alpha: document.getElementById('specAlpha'),
  Beta:  document.getElementById('specBeta'),
  Gamma: document.getElementById('specGamma'),
};

let currentPort    = DEFAULT_HTTP_PORT;
let spectrumTimer  = null;

// Per-band rolling max for normalisation (avoids importing numpy in JS)
const _bandMax = { Delta: 1e-9, Theta: 1e-9, Alpha: 1e-9, Beta: 1e-9, Gamma: 1e-9 };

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
  startSpectrumPolling();
}

function setOffline() {
  dot.className = 'dot offline';
  statusLabel.className = 'status-label offline';
  statusLabel.textContent = 'Offline';
  statusMeta.textContent = `Nothing found at localhost:${currentPort}`;
  openBtn.disabled = false;  // still allow clicking to open (will show browser error)
  stopSpectrumPolling();
}

// ── Spectrum polling ─────────────────────────────────────────────────────

async function fetchSpectrum() {
  const url = `http://localhost:${currentPort}/api/spectrum`;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.warming_up || !data.bands) return;
    updateSpectrumBars(data.bands);
  } catch {
    // server gone — stop polling silently
    stopSpectrumPolling();
  }
}

function updateSpectrumBars(bands) {
  // Average per-channel values → one scalar per band, then normalise via rolling max
  const avgs = {};
  for (const [band, vals] of Object.entries(bands)) {
    avgs[band] = vals.reduce((s, v) => s + v, 0) / (vals.length || 1);
  }
  // Update rolling max
  for (const band of Object.keys(_bandMax)) {
    if (avgs[band] > _bandMax[band]) _bandMax[band] = avgs[band];
  }
  // Write bar widths
  for (const [band, fill] of Object.entries(BAND_FILLS)) {
    if (!fill) continue;
    const pct = _bandMax[band] > 0 ? Math.min((avgs[band] / _bandMax[band]) * 100, 100) : 0;
    fill.style.width = `${pct.toFixed(1)}%`;
  }
  spectrumPanel.classList.add('visible');
}

function startSpectrumPolling() {
  stopSpectrumPolling();
  fetchSpectrum();  // immediate first fetch
  spectrumTimer = setInterval(fetchSpectrum, SPECTRUM_POLL_MS);
}

function stopSpectrumPolling() {
  if (spectrumTimer !== null) {
    clearInterval(spectrumTimer);
    spectrumTimer = null;
  }
  spectrumPanel.classList.remove('visible');
}

// ── Overlay injection ─────────────────────────────────────────────────────
// Simple action: inject overlay on the active tab when clicked.
// The overlay has its own close button, so no toggle state is needed.

const overlayLabel = overlayRow.querySelector('.overlay-label-group span');
const originalLabel = overlayLabel.textContent;

async function injectOverlayOnActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url) {
    showFeedback('No active tab', 'warn');
    return;
  }

  // Block restricted URLs
  if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') ||
      tab.url.startsWith('about:') || tab.url.startsWith('edge://')) {
    showFeedback('Cannot inject here', 'warn');
    return;
  }

  try {
    // Inject the overlay script
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['overlay.js']
    });
    
    // Send port config in case it's already injected (idempotent guard in overlay.js will prevent double-mount)
    await chrome.storage.local.set({ overlayPort: currentPort });
    
    showFeedback('Overlay shown ✓', 'success');
  } catch (err) {
    // Likely a permissions issue or the page is still loading
    showFeedback('Failed to inject', 'warn');
  }
}

function showFeedback(text, type) {
  overlayLabel.textContent = text;
  overlayRow.style.borderColor = type === 'success' ? 'var(--green)' : 'var(--yellow)';
  setTimeout(() => {
    overlayLabel.textContent = originalLabel;
    overlayRow.style.borderColor = '';
  }, 1500);
}

overlayRow.addEventListener('click', injectOverlayOnActiveTab);

// ── Chat Assistant injection ──────────────────────────────────────────────

const chatAssistantRow = document.getElementById('chatAssistantRow');
const chatLabel = chatAssistantRow.querySelector('.overlay-label-group span');
const originalChatLabel = chatLabel.textContent;

async function injectChatAssistantOnActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url) {
    showChatFeedback('No active tab', 'warn');
    return;
  }

  // Block restricted URLs
  if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') ||
      tab.url.startsWith('about:') || tab.url.startsWith('edge://')) {
    showChatFeedback('Cannot inject here', 'warn');
    return;
  }

  try {
    // Inject the chat assistant script
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['chat-assistant.js']
    });
    
    showChatFeedback('Assistant shown ✓', 'success');
  } catch (err) {
    // Likely a permissions issue or the page is still loading
    showChatFeedback('Failed to inject', 'warn');
  }
}

function showChatFeedback(text, type) {
  chatLabel.textContent = text;
  chatAssistantRow.style.borderColor = type === 'success' ? 'var(--green)' : 'var(--yellow)';
  setTimeout(() => {
    chatLabel.textContent = originalChatLabel;
    chatAssistantRow.style.borderColor = '';
  }, 1500);
}

chatAssistantRow.addEventListener('click', injectChatAssistantOnActiveTab);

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

// ── Extension self-update check ───────────────────────────────────────────

async function showUpdateBanner(latest) {
  updateVer.textContent = `v${currentVersion()} → v${latest}`;

  const isGit = await isGitCheckout();
  if (isGit) {
    updateHint.innerHTML =
      'Run <code>git pull</code> in the extension folder, then click ' +
      '<b>Reload</b> to apply.';
  } else {
    updateHint.innerHTML =
      'Pull the latest from <a href="#" id="repoLink">GitHub</a> (or ' +
      '<code>git pull</code>), then click <b>Reload</b> to apply.';
  }

  updatePanel.classList.add('visible');

  const repoLink = document.getElementById('repoLink');
  if (repoLink) {
    repoLink.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: REPO_URL });
      window.close();
    });
  }
}

async function checkForUpdate() {
  // Show cached result immediately for a snappy popup.
  try {
    const cached = await chrome.storage.local.get(['latestVersion', 'updateAvailable']);
    if (cached.updateAvailable && cached.latestVersion) {
      await showUpdateBanner(cached.latestVersion);
    }
  } catch { /* ignore */ }

  // Then refresh against GitHub in the background.
  try {
    const latest = await fetchLatestVersion();
    const available = isNewer(latest, currentVersion());
    await chrome.storage.local.set({
      latestVersion: latest,
      updateAvailable: available,
      lastChecked: Date.now(),
    });
    chrome.action.setBadgeText({ text: available ? '\u2022' : '' });
    if (available) {
      chrome.action.setBadgeBackgroundColor({ color: '#3fb950' });
      await showUpdateBanner(latest);
    } else {
      updatePanel.classList.remove('visible');
    }
  } catch { /* offline — keep cached banner state */ }
}

// ── Init ────────────────────────────────────────────────────────────────────

async function init() {
  const stored = await chrome.storage.sync.get({ port: DEFAULT_HTTP_PORT });
  currentPort = Number(stored.port) || DEFAULT_HTTP_PORT;
  portInput.value = currentPort;
  wsPortLabel.textContent = String(currentPort - 1);  // WS = HTTP port - 1

  await refresh();
  checkForUpdate();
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
  await chrome.storage.local.set({ overlayPort: val });
  saveBtn.textContent = 'Saved ✓';
  setTimeout(() => { saveBtn.textContent = 'Save'; }, 1500);
  stopSpectrumPolling();
  await refresh();
});

portInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveBtn.click();
});

updateCopyBtn.addEventListener('click', () => {
  navigator.clipboard.writeText('git pull').then(() => {
    const orig = updateCopyBtn.textContent;
    updateCopyBtn.textContent = 'Copied!';
    setTimeout(() => { updateCopyBtn.textContent = orig; }, 1500);
  }).catch(() => {});
});

updateReloadBtn.addEventListener('click', () => {
  chrome.runtime.reload();
});

// ── Start ────────────────────────────────────────────────────────────────────

init();
