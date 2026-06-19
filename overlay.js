/**
 * PiEEG Neural Overlay — content script
 * Injects a live EEG band-power HUD into any web page.
 * Injected programmatically by popup.js via chrome.scripting.executeScript.
 */
(function () {
  'use strict';

  const OVERLAY_ID = '__pieeg_neural_overlay';
  const POLL_MS    = 800;
  const BANDS      = ['Delta', 'Theta', 'Alpha', 'Beta', 'Gamma'];
  const GREEK      = { Delta: 'δ', Theta: 'θ', Alpha: 'α', Beta: 'β', Gamma: 'γ' };

  // Idempotent — do nothing if already mounted
  if (document.getElementById(OVERLAY_ID)) return;

  let port   = 1617;
  let timer  = null;
  const bMax = Object.fromEntries(BANDS.map(b => [b, 1e-9]));
  const fills = {};

  // ── Shadow DOM host (CSS isolation from the host page) ──────────────────
  const host = document.createElement('div');
  host.id = OVERLAY_ID;
  Object.assign(host.style, {
    position:      'fixed',
    bottom:        '16px',
    right:         '16px',
    zIndex:        '2147483647',
    pointerEvents: 'auto',
  });
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      .hud {
        background: rgba(13, 17, 23, 0.88);
        backdrop-filter: blur(20px) saturate(1.8);
        -webkit-backdrop-filter: blur(20px) saturate(1.8);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 14px;
        padding: 10px 13px 12px;
        width: 182px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5), 0 1px 0 rgba(255,255,255,0.06) inset;
        user-select: none;
        cursor: default;
      }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 9px;
      }
      .brand {
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        color: rgba(255,255,255,0.3);
      }
      .brand-accent { color: #00c2dc; }
      .label {
        font-size: 9.5px;
        font-weight: 600;
        letter-spacing: 0.04em;
        color: rgba(255,255,255,0.22);
        text-transform: uppercase;
      }
      .close-btn {
        background: none;
        border: none;
        cursor: pointer;
        color: rgba(255,255,255,0.22);
        line-height: 1;
        padding: 2px 3px;
        border-radius: 4px;
        transition: color 0.15s, background 0.15s;
        font-size: 12px;
        font-family: inherit;
      }
      .close-btn:hover { color: rgba(255,255,255,0.75); background: rgba(255,255,255,0.08); }
      .bands { display: flex; flex-direction: column; gap: 5px; }
      .row {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .lbl {
        font-size: 9px;
        font-family: 'SF Mono', 'Fira Mono', monospace;
        color: rgba(255,255,255,0.35);
        width: 34px;
        flex-shrink: 0;
        letter-spacing: 0.02em;
      }
      .track {
        flex: 1;
        height: 3px;
        background: rgba(255,255,255,0.06);
        border-radius: 2px;
        overflow: hidden;
      }
      .fill {
        height: 100%;
        border-radius: 2px;
        width: 0%;
        background: #00c2dc;
        transition: width 0.8s ease;
      }
      .footer {
        margin-top: 9px;
        font-size: 8.5px;
        color: rgba(255,255,255,0.15);
        text-align: center;
        letter-spacing: 0.05em;
      }
      .offline {
        font-size: 9.5px;
        color: rgba(255,255,255,0.25);
        text-align: center;
        padding: 6px 0 2px;
        display: none;
      }
    </style>
    <div class="hud">
      <div class="head">
        <span class="brand">Pi<span class="brand-accent">EEG</span></span>
        <span class="label">Neural Overlay</span>
        <button class="close-btn" id="closeBtn" title="Hide">✕</button>
      </div>
      <div class="bands" id="bands">
        ${BANDS.map(b => `
          <div class="row">
            <span class="lbl">${GREEK[b]} ${b}</span>
            <div class="track"><div class="fill" id="fill-${b}"></div></div>
          </div>`).join('')}
      </div>
      <div class="offline" id="offlineMsg">· server offline ·</div>
    </div>
  `;

  // Cache fill elements
  for (const b of BANDS) fills[b] = shadow.getElementById(`fill-${b}`);
  const bandsEl    = shadow.getElementById('bands');
  const offlineMsg = shadow.getElementById('offlineMsg');
  const closeBtn   = shadow.getElementById('closeBtn');

  // ── Close button ────────────────────────────────────────────────────────
  closeBtn.addEventListener('click', cleanup);

  // ── Spectrum polling ────────────────────────────────────────────────────
  function fetchSpectrum() {
    // Route through the background SW to avoid mixed-content blocks on HTTPS pages
    chrome.runtime.sendMessage({ type: 'PIEEG_FETCH_SPECTRUM', port }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok || !resp.data) {
        showOffline();
        return;
      }
      const data = resp.data;
      if (data.warming_up || !data.bands) { showOffline(); return; }
      updateBars(data.bands);
      showOnline();
    });
  }

  function updateBars(bands) {
    for (const [b, vals] of Object.entries(bands)) {
      const avg = Array.isArray(vals) ? vals.reduce((s, v) => s + v, 0) / (vals.length || 1) : vals;
      if (avg > bMax[b]) bMax[b] = avg;
      if (!fills[b]) continue;
      const pct = bMax[b] > 0 ? Math.min((avg / bMax[b]) * 100, 100) : 0;
      fills[b].style.width = `${pct.toFixed(1)}%`;
    }
  }

  function showOffline() {
    bandsEl.style.display = 'none';
    offlineMsg.style.display = 'block';
  }

  function showOnline() {
    bandsEl.style.display = '';
    offlineMsg.style.display = 'none';
  }

  function startPolling() {
    fetchSpectrum();
    timer = setInterval(fetchSpectrum, POLL_MS);
  }

  function stopPolling() {
    if (timer !== null) { clearInterval(timer); timer = null; }
  }

  function cleanup() {
    stopPolling();
    host.remove();
  }

  // ── Init ─────────────────────────────────────────────────────────────────
  chrome.storage.local.get(['overlayPort'], ({ overlayPort }) => {
    port = overlayPort || 1617;
    document.body.appendChild(host);
    startPolling();
  });

  // ── Message listener (popup toggle-off or port change) ──────────────────
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'PIEEG_OVERLAY_REMOVE') {
      cleanup();
    }
  });
})();
