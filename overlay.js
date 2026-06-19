/**
 * PiEEG Neural Overlay — "Brain Insights" content script
 * ---------------------------------------------------------------------------
 * Turns raw EEG band power (GET /api/spectrum) into honest, scientifically
 * grounded real-time cognitive-state estimates and renders them as a
 * world-class glass HUD on any web page.
 *
 * Indices (all ratio-based, peer-reviewed, computed in-browser):
 *   Engagement = β / (α + θ)        Pope, Bogart & Bartolome (1995)
 *   Workload   = θ / α              Gevins et al. (1997); Holm (2009)
 *   Fatigue    = (θ + α) / β        Eoh, Chung & Kim (2005); Jap (2009)
 *   Calm       = α / total          alpha relative power (Pfurtscheller & Lopes da Silva, 1999)
 *
 * Honesty contract: every level is normalised against an *adaptive within-
 * session baseline* (EWMA z-score → logistic). These are RELATIVE, descriptive
 * estimates — not absolute or clinical measures. Confidence reflects baseline
 * coverage and live signal stability. All of this is disclosed in the details
 * panel. We are designers and scientists.
 *
 * Injected programmatically by popup.js via chrome.scripting.executeScript.
 */
(function () {
  'use strict';

  const OVERLAY_ID  = '__pieeg_neural_overlay';
  const POLL_MS     = 800;                  // ~1.25 Hz, matches popup
  const DT          = POLL_MS / 1000;
  const BANDS       = ['Delta', 'Theta', 'Alpha', 'Beta', 'Gamma'];
  const GREEK       = { Delta: 'δ', Theta: 'θ', Alpha: 'α', Beta: 'β', Gamma: 'γ' };
  const EPS         = 1e-9;
  const MIN_SAMPLES = 18;                    // ~14 s before we trust levels

  // Idempotent — never double-mount.
  if (document.getElementById(OVERLAY_ID)) return;

  let port  = 1617;
  let timer = null;

  // ── Math helpers ──────────────────────────────────────────────────────────
  const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const logistic = (z) => 1 / (1 + Math.exp(-z));
  const alphaFor = (tau) => 1 - Math.exp(-DT / tau);   // EWMA coefficient for time constant τ

  // Adaptive baseline (EWMA mean + variance) → relative level in [0,1].
  function makeStat(tau) { return { mean: null, var: 1, a: alphaFor(tau) }; }
  function statPush(s, x) {
    if (s.mean === null) { s.mean = x; s.var = 1; return; }
    const d = x - s.mean;
    s.mean += s.a * d;
    s.var = (1 - s.a) * (s.var + s.a * d * d);
  }
  function statLevel(s, x) {
    if (s.mean === null) return 0.5;
    const z = (x - s.mean) / (Math.sqrt(s.var) + EPS);
    return logistic(1.5 * clamp(z, -3, 3));
  }

  // Fast/slow EMA pair for trend detection on a normalised value.
  function makeTrend() { return { fast: null, slow: null, af: alphaFor(4), as: alphaFor(24) }; }
  function trendPush(t, x) {
    t.fast = t.fast === null ? x : t.fast + t.af * (x - t.fast);
    t.slow = t.slow === null ? x : t.slow + t.as * (x - t.slow);
  }
  function trendDelta(t) { return (t.fast === null || t.slow === null) ? 0 : t.fast - t.slow; }

  // ── State ─────────────────────────────────────────────────────────────────
  const stat = {
    engagement: makeStat(110), workload: makeStat(110),
    fatigue:    makeStat(110), calm:     makeStat(110),
  };
  const trend = {
    engagement: makeTrend(), workload: makeTrend(),
    fatigue:    makeTrend(), calm:     makeTrend(),
  };
  const totalHist = [];                     // recent total power for quality CV
  let sampleCount = 0;
  let stateKey    = null;
  let stateStart  = Date.now();
  const live = { eng: 0.5, work: 0.5, fat: 0.5, calm: 0.5, on: false }; // shared w/ waveform RAF

  // ── Icons (inline SVG, currentColor) ───────────────────────────────────────
  const ICON = {
    activity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-7 4 14 2.5-7H21"/></svg>',
    shield:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-3 8.2-7 10-4-1.8-7-5.6-7-10V6z"/></svg>',
    trend:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg>',
    bulb:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1v.2h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>',
    info:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
  };

  // ── Shadow host ─────────────────────────────────────────────────────────────
  const host = document.createElement('div');
  host.id = OVERLAY_ID;
  Object.assign(host.style, {
    position: 'fixed', top: '16px', right: '16px',
    zIndex: '2147483647', pointerEvents: 'auto',
  });
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      .panel {
        --bg:      rgba(11, 14, 20, 0.82);
        --stroke:  rgba(255,255,255,0.08);
        --card:    rgba(255,255,255,0.035);
        --card-bd: rgba(255,255,255,0.06);
        --t1:      rgba(255,255,255,0.94);
        --t2:      rgba(255,255,255,0.56);
        --t3:      rgba(255,255,255,0.34);
        --good:    #46d18a;
        --amber:   #e2b04a;
        --warn:    #f0883e;
        --blue:    #6ba4ff;
        --violet:  #a98bff;
        --cyan:    #00c2dc;
        width: 300px;
        background: var(--bg);
        backdrop-filter: blur(22px) saturate(1.7);
        -webkit-backdrop-filter: blur(22px) saturate(1.7);
        border: 1px solid var(--stroke);
        border-radius: 20px;
        padding: 14px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        color: var(--t1);
        box-shadow: 0 24px 70px rgba(0,0,0,0.55), 0 1px 0 rgba(255,255,255,0.05) inset;
        user-select: none;
        animation: rise .45s cubic-bezier(.16,1,.3,1);
      }
      @keyframes rise { from { opacity:0; transform: translateY(10px) scale(.98); } to { opacity:1; transform:none; } }

      /* Header */
      .head { display:flex; align-items:center; gap:8px; cursor:grab; margin-bottom:12px; }
      .head:active { cursor:grabbing; }
      .title { font-size:15px; font-weight:650; letter-spacing:-0.01em; flex:1; }
      .live { display:flex; align-items:center; gap:5px; font-size:10.5px; font-weight:600;
              color:var(--good); padding:3px 8px; border-radius:999px;
              background:rgba(70,209,138,0.12); border:1px solid rgba(70,209,138,0.22); }
      .live .pulse { width:6px; height:6px; border-radius:50%; background:var(--good);
              box-shadow:0 0 0 0 rgba(70,209,138,0.6); animation:pulse 1.8s infinite; }
      .live.off { color:var(--t3); background:rgba(255,255,255,0.04); border-color:var(--card-bd); }
      .live.off .pulse { background:var(--t3); animation:none; box-shadow:none; }
      @keyframes pulse { 0%{box-shadow:0 0 0 0 rgba(70,209,138,.5);} 70%{box-shadow:0 0 0 7px rgba(70,209,138,0);} 100%{box-shadow:0 0 0 0 rgba(70,209,138,0);} }
      .x { background:none; border:none; cursor:pointer; color:var(--t3); width:22px; height:22px;
           border-radius:7px; font-size:13px; line-height:1; transition:.15s; display:grid; place-items:center; }
      .x:hover { color:var(--t1); background:rgba(255,255,255,0.08); }

      /* Pills */
      .pills { display:flex; gap:8px; margin-bottom:12px; }
      .pill { flex:1; display:flex; align-items:center; gap:7px; padding:8px 10px;
              background:var(--card); border:1px solid var(--card-bd); border-radius:12px; }
      .pill svg { width:15px; height:15px; flex-shrink:0; }
      .pill .pk { font-size:10.5px; color:var(--t2); }
      .pill .pv { font-size:10.5px; font-weight:650; }
      .pill.sig svg { color:var(--good); }
      .pill.conf svg { color:var(--amber); }

      /* Hero */
      .hero { position:relative; border-radius:16px; overflow:hidden; margin-bottom:10px;
              min-height:96px; border:1px solid rgba(255,255,255,0.07);
              background:linear-gradient(135deg,#241a45 0%,#1a2150 55%,#102036 100%); }
      .hero canvas { position:absolute; inset:0; width:100%; height:100%; opacity:.9; }
      .hero .hc { position:relative; padding:14px 15px 16px; }
      .hero .ht { font-size:14.5px; font-weight:650; letter-spacing:-0.01em; margin-bottom:6px; }
      .hero .hd { font-size:11.5px; line-height:1.5; color:rgba(255,255,255,0.72); }

      /* Cards */
      .card { display:flex; gap:11px; align-items:flex-start; padding:12px 13px; margin-bottom:8px;
              background:var(--card); border:1px solid var(--card-bd); border-radius:14px; }
      .card .ci { width:30px; height:30px; border-radius:9px; flex-shrink:0; display:grid; place-items:center; }
      .card .ci svg { width:16px; height:16px; }
      .card .ci.t { background:rgba(107,164,255,0.14); color:var(--blue); }
      .card .ci.b { background:rgba(226,176,74,0.14); color:var(--amber); }
      .card .ctext { font-size:12px; line-height:1.45; color:var(--t1); padding-top:1px; }

      .summary { display:flex; gap:11px; align-items:center; padding:11px 13px; margin-bottom:2px;
                 background:var(--card); border:1px solid var(--card-bd); border-radius:14px; }
      .summary .ci { width:30px; height:30px; border-radius:9px; flex-shrink:0; display:grid; place-items:center;
                     background:rgba(169,139,255,0.14); color:var(--violet); }
      .summary .ci svg { width:16px; height:16px; }
      .summary .stext { font-size:11.5px; line-height:1.5; color:var(--t2); }
      .summary b { font-weight:650; }

      .up   { color:var(--blue); }     .vio  { color:var(--violet); }
      .warn { color:var(--warn); }     .good { color:var(--good); }
      .flat { color:var(--t2); }       .amber{ color:var(--amber); }

      /* Details */
      .detbtn { width:100%; margin-top:8px; display:flex; align-items:center; justify-content:center; gap:6px;
                background:none; border:none; cursor:pointer; color:var(--t3); font-size:10px;
                font-weight:600; letter-spacing:0.05em; text-transform:uppercase; padding:4px;
                transition:.15s; font-family:inherit; }
      .detbtn:hover { color:var(--t2); }
      .detbtn svg { width:12px; height:12px; }
      .details { max-height:0; overflow:hidden; transition:max-height .35s cubic-bezier(.16,1,.3,1); }
      .details.open { max-height:340px; }
      .det-in { padding-top:10px; margin-top:8px; border-top:1px solid var(--stroke); }
      .bands { display:flex; flex-direction:column; gap:6px; margin-bottom:10px; }
      .row { display:flex; align-items:center; gap:8px; }
      .row .bl { font-size:9.5px; font-family:'SF Mono','Fira Mono',monospace; color:var(--t3); width:42px; }
      .track { flex:1; height:4px; background:rgba(255,255,255,0.06); border-radius:3px; overflow:hidden; }
      .fill { height:100%; width:0%; border-radius:3px; transition:width .8s cubic-bezier(.16,1,.3,1); }
      .fill.Delta{background:#5a6cff;} .fill.Theta{background:#7c5cff;} .fill.Alpha{background:#00c2dc;}
      .fill.Beta{background:#46d18a;}  .fill.Gamma{background:#e2b04a;}
      .idx { display:grid; grid-template-columns:1fr 1fr; gap:6px 12px; margin-bottom:10px; }
      .idx div { font-size:10px; color:var(--t2); display:flex; justify-content:space-between; }
      .idx b { color:var(--t1); font-variant-numeric:tabular-nums; }
      .caveat { font-size:9.5px; line-height:1.5; color:var(--t3); }
      .caveat b { color:var(--t2); }

      .offline { text-align:center; font-size:11px; color:var(--t3); padding:18px 0; }
    </style>

    <div class="panel" id="panel">
      <div class="head" id="head">
        <span class="title">Brain Insights</span>
        <span class="live off" id="live"><span class="pulse"></span><span id="liveTxt">Offline</span></span>
        <button class="x" id="closeBtn" title="Hide">✕</button>
      </div>

      <div id="body">
        <div class="pills">
          <div class="pill sig">${ICON.activity}<div><div class="pk">Signal</div><div class="pv" id="sigVal">—</div></div></div>
          <div class="pill conf">${ICON.shield}<div><div class="pk">Confidence</div><div class="pv" id="confVal">—</div></div></div>
        </div>

        <div class="hero">
          <canvas id="wave"></canvas>
          <div class="hc">
            <div class="ht" id="stateTitle">Calibrating…</div>
            <div class="hd" id="stateDesc">Learning your baseline brain rhythms.</div>
          </div>
        </div>

        <div class="card"><div class="ci t">${ICON.trend}</div><div class="ctext" id="insight">Gathering data…</div></div>
        <div class="card"><div class="ci b">${ICON.bulb}</div><div class="ctext" id="suggest">Sit comfortably and breathe.</div></div>
        <div class="summary"><div class="ci">${ICON.trend}</div><div class="stext" id="summary">Building baseline…</div></div>

        <button class="detbtn" id="detBtn">${ICON.info}<span>Method &amp; raw signals</span></button>
        <div class="details" id="details">
          <div class="det-in">
            <div class="bands" id="bands">
              ${BANDS.map(b => `<div class="row"><span class="bl">${GREEK[b]} ${b}</span><div class="track"><div class="fill ${b}" id="fill-${b}"></div></div></div>`).join('')}
            </div>
            <div class="idx" id="idx">
              <div>Engagement <b id="ix-eng">—</b></div>
              <div>Workload <b id="ix-work">—</b></div>
              <div>Fatigue <b id="ix-fat">—</b></div>
              <div>Calm <b id="ix-calm">—</b></div>
            </div>
            <div class="caveat">
              <b>How to read this.</b> Levels are relative to your current session
              baseline (adaptive z-scores), not absolute or clinical values.
              Engagement = β/(α+θ) · Workload = θ/α · Fatigue = (θ+α)/β ·
              Calm = α / total. Refs: Pope 1995; Gevins 1997 & Holm 2009;
              Eoh 2005 & Jap 2009; Pfurtscheller & Lopes da Silva 1999.
            </div>
          </div>
        </div>

        <div class="offline" id="offlineMsg" style="display:none">Waiting for PiEEG server…</div>
      </div>
    </div>
  `;

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const $ = (id) => shadow.getElementById(id);
  const els = {
    head: $('head'), live: $('live'), liveTxt: $('liveTxt'), body: $('body'),
    sigVal: $('sigVal'), confVal: $('confVal'),
    stateTitle: $('stateTitle'), stateDesc: $('stateDesc'),
    insight: $('insight'), suggest: $('suggest'), summary: $('summary'),
    detBtn: $('detBtn'), details: $('details'),
    idx: { eng: $('ix-eng'), work: $('ix-work'), fat: $('ix-fat'), calm: $('ix-calm') },
    fills: Object.fromEntries(BANDS.map(b => [b, $(`fill-${b}`)])),
    offline: $('offlineMsg'), wave: $('wave'),
  };
  const bandMax = Object.fromEntries(BANDS.map(b => [b, EPS]));

  // ── Close + details + drag ──────────────────────────────────────────────────
  $('closeBtn').addEventListener('click', cleanup);
  els.detBtn.addEventListener('click', () => els.details.classList.toggle('open'));
  enableDrag(els.head, host);

  function enableDrag(handle, target) {
    let sx, sy, ox, oy, dragging = false;
    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('.x')) return;
      dragging = true;
      const r = target.getBoundingClientRect();
      ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY;
      target.style.right = 'auto'; target.style.bottom = 'auto';
      target.style.left = `${ox}px`; target.style.top = `${oy}px`;
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const nx = clamp(ox + e.clientX - sx, 4, innerWidth  - target.offsetWidth  - 4);
      const ny = clamp(oy + e.clientY - sy, 4, innerHeight - target.offsetHeight - 4);
      target.style.left = `${nx}px`; target.style.top = `${ny}px`;
    });
    window.addEventListener('mouseup', () => { dragging = false; });
  }

  // ── Data ingest ─────────────────────────────────────────────────────────────
  function fetchSpectrum() {
    chrome.runtime.sendMessage({ type: 'PIEEG_FETCH_SPECTRUM', port }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok || !resp.data) return setLive(false, 'Offline');
      const data = resp.data;
      if (data.warming_up || !data.bands) return setLive(false, 'Calibrating');
      ingest(data.bands);
    });
  }

  function meanBands(bands) {
    const m = {};
    for (const b of BANDS) {
      const v = bands[b];
      m[b] = Array.isArray(v) ? v.reduce((s, x) => s + x, 0) / (v.length || 1) : (Number(v) || 0);
    }
    return m;
  }

  function ingest(bands) {
    const m = meanBands(bands);
    const total = BANDS.reduce((s, b) => s + m[b], 0) || EPS;

    // Raw indices (guarded ratios).
    const raw = {
      engagement: m.Beta / (m.Alpha + m.Theta + EPS),
      workload:   m.Theta / (m.Alpha + EPS),
      fatigue:    (m.Theta + m.Alpha) / (m.Beta + EPS),
      calm:       m.Alpha / total,
    };

    // Normalise vs adaptive baseline, then track trend.
    const norm = {};
    for (const k of Object.keys(raw)) {
      norm[k] = statLevel(stat[k], raw[k]);
      statPush(stat[k], raw[k]);
      trendPush(trend[k], norm[k]);
    }

    sampleCount++;
    totalHist.push(total);
    if (totalHist.length > 8) totalHist.shift();

    live.eng = norm.engagement; live.work = norm.workload;
    live.fat = norm.fatigue;    live.calm = norm.calm; live.on = true;

    const quality = signalQuality(m);
    const conf    = confidence(quality);
    setLive(true, 'Live');
    render(m, norm, quality, conf);
  }

  // ── Signal quality & confidence ─────────────────────────────────────────────
  function signalQuality(m) {
    for (const b of BANDS) if (!isFinite(m[b]) || m[b] <= 0) return { key: 'noisy', score: 0 };
    if (totalHist.length < 3) return { key: 'fair', score: 0.5 };
    const mean = totalHist.reduce((s, v) => s + v, 0) / totalHist.length;
    const sd = Math.sqrt(totalHist.reduce((s, v) => s + (v - mean) ** 2, 0) / totalHist.length);
    const cv = sd / (mean + EPS);
    if (cv < 0.15) return { key: 'good', score: 1 };
    if (cv < 0.40) return { key: 'fair', score: 0.5 };
    return { key: 'noisy', score: 0.1 };
  }

  function confidence(quality) {
    const baseline = clamp(sampleCount / MIN_SAMPLES, 0, 1);
    const s = 0.5 * baseline + 0.5 * quality.score;
    if (s < 0.40) return { key: 'low',         cls: 'warn'  };
    if (s < 0.62) return { key: 'medium',      cls: 'amber' };
    if (s < 0.82) return { key: 'medium-high', cls: 'amber' };
    return { key: 'high', cls: 'good' };
  }

  // ── Trend wording ───────────────────────────────────────────────────────────
  // semantic: 'neutral' (rise=blue), 'positive' (rise=good), 'caution' (rise=warn)
  function trendWord(t, semantic) {
    const d = trendDelta(t);
    const mag = Math.abs(d);
    if (mag < 0.03) return { word: 'stable', cls: 'flat' };
    const rising = d > 0;
    const strong = mag >= 0.08;
    const word = strong ? (rising ? 'rising' : 'falling') : (rising ? 'slight rise' : 'slight dip');
    let cls;
    if (semantic === 'caution')      cls = rising ? 'warn' : 'good';
    else if (semantic === 'positive') cls = rising ? 'good' : 'warn';
    else                              cls = rising ? 'up' : 'flat';
    return { word, cls };
  }

  // ── State narrative ─────────────────────────────────────────────────────────
  function classify(norm) {
    if (norm.fatigue > 0.66 && trendDelta(trend.fatigue) > 0.02) return 'fatigue';
    if (norm.workload > 0.66)                                     return 'load';
    if (norm.engagement < 0.34)                                   return 'disengaged';
    if (norm.calm > 0.6 && norm.workload < 0.45)                  return 'calm';
    if (norm.engagement > 0.6 && norm.workload >= 0.4 && norm.workload <= 0.7) return 'focus';
    return 'balanced';
  }

  function fmtDur(ms) {
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60), r = s % 60;
    return r ? `${m} min ${r}s` : `${m} min`;
  }

  const STATE_TITLE = {
    fatigue: 'Rising fatigue', load: 'High cognitive load', disengaged: 'Low engagement',
    calm: 'Relaxed & calm', focus: 'Focused & engaged', balanced: 'Balanced & steady',
  };

  function narrative(key) {
    if (key !== stateKey) { stateKey = key; stateStart = Date.now(); }
    const dur = fmtDur(Date.now() - stateStart);
    const eT = trendWord(trend.engagement, 'positive').word;
    switch (key) {
      case 'load':       return `Workload has been elevated for ${dur} while engagement stayed ${eT}.`;
      case 'fatigue':    return `Fatigue markers (slow-wave power) have been climbing for ${dur}.`;
      case 'disengaged': return `Attention markers have stayed low for ${dur} — focus may be drifting.`;
      case 'calm':       return `Alpha rhythms are dominant for ${dur} — a relaxed, low-effort state.`;
      case 'focus':      return `Engagement and workload are well-matched for ${dur} — a productive zone.`;
      default:           return `Rhythms are evenly balanced — steady for ${dur}.`;
    }
  }

  function insightText() {
    const cand = [
      { t: trend.workload,   up: 'Workload is climbing', dn: 'Workload is easing' },
      { t: trend.fatigue,    up: 'Fatigue markers are rising', dn: 'Fatigue markers are receding' },
      { t: trend.engagement, up: 'Engagement is picking up', dn: 'Engagement is fading' },
      { t: trend.calm,       up: 'Alpha is rebounding — a brief mental pause', dn: 'Alpha is dropping — effort is increasing' },
    ];
    let best = cand[0], bestMag = Math.abs(trendDelta(cand[0].t));
    for (const c of cand) { const mg = Math.abs(trendDelta(c.t)); if (mg > bestMag) { best = c; bestMag = mg; } }
    if (bestMag < 0.03) return 'Signals are holding steady right now.';
    return `${trendDelta(best.t) > 0 ? best.up : best.dn} over the last few moments.`;
  }

  function suggestText(key) {
    switch (key) {
      case 'load':       return 'Capture the current decision or jot one note before moving on.';
      case 'fatigue':    return 'A 30-second pause — look away and breathe — may reset focus.';
      case 'disengaged': return 'Switching task or standing up briefly can re-engage attention.';
      case 'calm':       return 'A good window for light reading or reflective work.';
      case 'focus':      return 'You\'re in flow — protect this block from interruptions.';
      default:           return 'Steady state — a fine moment to start something new.';
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  function render(m, norm, quality, conf) {
    const qCls = quality.key === 'good' ? 'good' : quality.key === 'fair' ? 'amber' : 'warn';
    els.sigVal.textContent = quality.key;
    els.sigVal.className = 'pv ' + qCls;

    if (sampleCount < MIN_SAMPLES) {
      els.confVal.textContent = 'calibrating';
      els.confVal.className = 'pv flat';
      const pct = Math.round((sampleCount / MIN_SAMPLES) * 100);
      els.stateTitle.textContent = 'Calibrating…';
      els.stateDesc.textContent = `Learning your baseline rhythms — ${pct}%`;
    } else {
      els.confVal.textContent = conf.key;
      els.confVal.className = 'pv ' + conf.cls;

      const key = classify(norm);
      els.stateTitle.textContent = `Current state: ${STATE_TITLE[key]}`;
      els.stateDesc.textContent = narrative(key);
      els.insight.textContent = insightText();
      els.suggest.textContent = suggestText(key);

      const e = trendWord(trend.engagement, 'positive');
      const w = trendWord(trend.workload,   'neutral');
      const f = trendWord(trend.fatigue,    'caution');
      els.summary.innerHTML =
        `Engagement <b class="${e.cls}">${e.word}</b> · ` +
        `Workload <b class="${w.cls}">${w.word}</b> · ` +
        `Fatigue <b class="${f.cls}">${f.word}</b>`;
    }

    // Details: raw band bars (rolling-max normalised) + index percentages.
    for (const b of BANDS) {
      if (m[b] > bandMax[b]) bandMax[b] = m[b];
      const pct = bandMax[b] > 0 ? clamp((m[b] / bandMax[b]) * 100, 0, 100) : 0;
      els.fills[b].style.width = `${pct.toFixed(1)}%`;
    }
    els.idx.eng.textContent  = `${Math.round(norm.engagement * 100)}%`;
    els.idx.work.textContent = `${Math.round(norm.workload   * 100)}%`;
    els.idx.fat.textContent  = `${Math.round(norm.fatigue    * 100)}%`;
    els.idx.calm.textContent = `${Math.round(norm.calm       * 100)}%`;
  }

  function setLive(on, label) {
    live.on = on;
    els.live.classList.toggle('off', !on);
    els.liveTxt.textContent = label;
    const calibrating = label === 'Calibrating';
    els.offline.style.display = (on || calibrating) ? 'none' : '';
    els.body.querySelectorAll('.pills,.hero,.card,.summary,.detbtn,.details').forEach((el) => {
      el.style.display = (on || calibrating) ? '' : 'none';
    });
    if (calibrating) {
      els.stateTitle.textContent = 'Calibrating…';
      els.stateDesc.textContent = 'Server is warming up its spectral estimate.';
    }
  }

  // ── Hero waveform (data-driven, animated) ───────────────────────────────────
  const ctx = els.wave.getContext('2d');
  const waveH = 96;
  let raf = null, phase = 0, cw = 272;

  function sizeCanvas() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const rect = els.wave.getBoundingClientRect();
    cw = rect.width || 272;
    els.wave.width = cw * dpr;
    els.wave.height = waveH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawWave() {
    raf = requestAnimationFrame(drawWave);
    sizeCanvas();
    ctx.clearRect(0, 0, cw, waveH);
    phase += 0.012 + live.work * 0.02;       // workload → faster flow
    const layers = [
      { amp: 10 + live.calm * 16, freq: 1.1, sp: 1.0, col: 'rgba(169,139,255,', a: 0.55 },
      { amp: 8  + live.eng  * 18, freq: 1.7, sp: 1.5, col: 'rgba(107,164,255,', a: 0.50 },
      { amp: 6  + live.fat  * 14, freq: 2.4, sp: 0.7, col: 'rgba(0,194,220,',   a: 0.40 },
    ];
    for (const L of layers) {
      const grad = ctx.createLinearGradient(0, 0, cw, 0);
      grad.addColorStop(0, L.col + '0)');
      grad.addColorStop(0.5, L.col + L.a + ')');
      grad.addColorStop(1, L.col + '0)');
      ctx.beginPath();
      for (let x = 0; x <= cw; x += 4) {
        const y = waveH / 2
          + Math.sin((x / cw) * Math.PI * 2 * L.freq + phase * L.sp) * L.amp
          + Math.sin((x / cw) * Math.PI * 4 * L.freq - phase * L.sp * 0.6) * (L.amp * 0.3);
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────
  function cleanup() {
    if (timer) { clearInterval(timer); timer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    host.remove();
  }

  chrome.storage.local.get(['overlayPort'], ({ overlayPort }) => {
    port = overlayPort || 1617;
    document.body.appendChild(host);
    drawWave();
    fetchSpectrum();
    timer = setInterval(fetchSpectrum, POLL_MS);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'PIEEG_OVERLAY_REMOVE') cleanup();
  });
})();
