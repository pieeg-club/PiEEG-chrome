/**
 * PiEEG Chrome Extension — update.js
 *
 * Shared update-check helpers used by both the popup and the background
 * service worker. Since this is an *unpacked* extension, Chrome cannot
 * auto-update it (the `update_url` / self-hosted-XML mechanism only works
 * for packed .crx installed via the Web Store or enterprise policy).
 *
 * Instead we compare the running manifest version against the version on
 * GitHub `main`, surface a banner + toolbar badge, and let the user apply
 * the update with a single `chrome.runtime.reload()` after they `git pull`.
 */

export const REPO     = 'pieeg-club/PiEEG-chrome';
export const REPO_URL = `https://github.com/${REPO}`;

// Raw manifest on the default branch — reflects an update the moment it is pushed.
const RAW_MANIFEST = `https://raw.githubusercontent.com/${REPO}/main/manifest.json`;

/** Fetch the latest version string from GitHub `main`. Throws on failure. */
export async function fetchLatestVersion() {
  const res = await fetch(RAW_MANIFEST, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (typeof data.version !== 'string') throw new Error('manifest has no version');
  return data.version;
}

/** The version currently running from disk. */
export function currentVersion() {
  return chrome.runtime.getManifest().version;
}

/** Numeric semver comparison: is `remote` strictly newer than `local`? */
export function isNewer(remote, local) {
  const r = String(remote).split('.').map((n) => parseInt(n, 10) || 0);
  const l = String(local).split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(r.length, l.length);
  for (let i = 0; i < len; i++) {
    const a = r[i] || 0;
    const b = l[i] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return false;
}

/**
 * Best-effort detection of a git checkout vs a plain copied folder.
 * Returns true only if Chrome serves `.git/HEAD` from the extension dir.
 * If Chrome doesn't expose dotfolders this returns false and callers
 * should fall back to showing both git + download instructions.
 */
export async function isGitCheckout() {
  try {
    const res = await fetch(chrome.runtime.getURL('.git/HEAD'), { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}
