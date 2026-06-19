/**
 * PiEEG Chrome Extension — background.js (service worker)
 *
 * Passively checks GitHub `main` for a newer version and shows a green dot
 * badge on the toolbar icon when an update is available — so users know
 * without having to open the popup.
 *
 * Cadence: once on install, on browser startup, and every 6 hours via alarm.
 * Results are cached in chrome.storage.local; the popup reads the same state.
 */

import { fetchLatestVersion, isNewer, currentVersion } from './update.js';

const ALARM_NAME      = 'pieeg-update-check';
const CHECK_PERIOD_MIN = 360;                 // 6 hours
const MIN_INTERVAL_MS  = 60 * 60 * 1000;      // don't re-fetch more than hourly on SW wake

// Restore badge from cached state every time the worker spins up.
chrome.storage.local.get('updateAvailable').then(({ updateAvailable }) => {
  setBadge(!!updateAvailable);
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: CHECK_PERIOD_MIN });
  checkForUpdate(true);
});

chrome.runtime.onStartup.addListener(() => checkForUpdate(true));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) checkForUpdate(true);
});

/**
 * @param {boolean} force - when false, skips the network call if we checked
 *                          within the last hour (and just restores the badge).
 */
async function checkForUpdate(force = false) {
  try {
    if (!force) {
      const { lastChecked, updateAvailable } = await chrome.storage.local.get([
        'lastChecked',
        'updateAvailable',
      ]);
      if (lastChecked && Date.now() - lastChecked < MIN_INTERVAL_MS) {
        setBadge(!!updateAvailable);
        return;
      }
    }

    const latest = await fetchLatestVersion();
    const updateAvailable = isNewer(latest, currentVersion());
    await chrome.storage.local.set({
      latestVersion: latest,
      updateAvailable,
      lastChecked: Date.now(),
    });
    setBadge(updateAvailable);
  } catch {
    // Offline or rate-limited — keep whatever state we already have.
  }
}

function setBadge(on) {
  chrome.action.setBadgeText({ text: on ? '\u2022' : '' });
  if (on) chrome.action.setBadgeBackgroundColor({ color: '#3fb950' });
}

// ── Spectrum proxy ─────────────────────────────────────────────────────────
// Content scripts on HTTPS pages can't fetch http://localhost directly
// (mixed-content block). Route through the SW which has no such restriction.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'PIEEG_FETCH_SPECTRUM') return false;
  const port = msg.port || 1617;
  fetch(`http://localhost:${port}/api/spectrum`, { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(data => sendResponse({ ok: true, data }))
    .catch(() => sendResponse({ ok: false }));
  return true; // keep channel open for async response
});
