# PiEEG Chrome Extension

Chrome extension (Manifest V3) that monitors your local [PiEEG server](https://github.com/pieeg-club/PiEEG-server) and opens the dashboard with one click.

## Features

- **Status indicator** — checks `http://localhost:1617/api/info` on open; shows green (running), red (offline), or yellow (checking)
- **Server version** displayed when running
- **Open Dashboard** — opens `http://localhost:1617` in a new tab
- **WS port copy** — copies the WebSocket URL (`ws://localhost:1616`) to clipboard
- **Configurable port** — change the HTTP port in the settings row (persisted via `chrome.storage.sync`)
- **Brain Insights overlay** — an on-page glass HUD that turns live band power into honest, real-time cognitive-state estimates (cognitive load, engagement, fatigue, calm), a plain-language read-out, a signal-quality + confidence badge, and an animated data-driven waveform. Toggle it from the popup; drag it anywhere; expand **Method & raw signals** for the raw bands, index values, and caveats.
- **Update checker** — compares the running version against GitHub `main`; shows a toolbar badge + in-popup banner with a one-click reload when an update is available

### How Brain Insights stays honest

The overlay never claims absolute or clinical readings. It derives four ratio-based indices that are well established in the EEG literature and normalises each against an **adaptive within-session baseline** (EWMA z-score → logistic), so every level is *relative to your own recent activity*:

| Index | Formula | Reference |
|-------|---------|-----------|
| Engagement | β / (α + θ) | Pope, Bogart & Bartolome (1995) |
| Workload | θ / α | Gevins et al. (1997); Holm (2009) |
| Fatigue | (θ + α) / β | Eoh, Chung & Kim (2005); Jap (2009) |
| Calm | α / total power | alpha relative power (Pfurtscheller) |

Confidence reflects baseline coverage and live signal stability (coefficient of variation of total power); trends compare a fast vs slow EMA with a deadband to avoid jitter. All formulas and caveats are shown in the overlay's expandable details panel.

## Install

Clone the repo so you can update it later with `git pull`:

```bash
git clone https://github.com/pieeg-club/PiEEG-chrome.git
cd PiEEG-chrome
```

Then load it in Chrome:

1. Generate icons (one-time):
   ```bash
   node create-icons.js
   ```

2. Open Chrome and go to `chrome://extensions`

3. Enable **Developer mode** (top-right toggle)

4. Click **Load unpacked** and select the `PiEEG-chrome/` folder

5. The PiEEG icon will appear in the toolbar (pin it from the puzzle-piece menu)

## Updating

This is an *unpacked* extension, so Chrome does **not** auto-update it. The
extension checks GitHub `main` for a newer version (on open, and every 6 h in
the background) and shows a green dot on the toolbar icon plus a banner in the
popup when one is available.

To apply an update:

```bash
git pull
```

Then click **Reload** in the popup banner (this calls `chrome.runtime.reload()`
for you — no need to visit `chrome://extensions`).

> Not using git? Download the latest source from GitHub, replace the folder
> contents, then click **Reload**.

> **Why no fully-automatic updates?** Chrome's self-hosted `update_url` /
> update-XML mechanism only works for packed `.crx` extensions installed via
> the Web Store or enterprise policy — it is ignored for unpacked extensions.

## Default ports

| Service | Port |
|---------|------|
| HTTP dashboard | `1617` |
| WebSocket stream | `1616` |

These match the PiEEG server defaults. If you run the server on a different port, change it in the extension's settings row.

## Project structure

```
PiEEG-chrome/
├── manifest.json       # Manifest V3
├── popup.html          # Extension popup UI
├── popup.js            # Status check + button logic
├── overlay.js          # Brain Insights on-page HUD (cognitive-state estimates)
├── background.js       # Service worker: update badge checker + spectrum proxy
├── update.js           # Shared update-check helpers
├── create-icons.js     # Generates PNG icons (run once)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Permissions used

| Permission | Why |
|------------|-----|
| `storage` | Persist the configured server port |
| `tabs` | Open the dashboard in a new tab |
| `alarms` | Schedule the periodic update check |
| `host_permissions: http://localhost/*` | Fetch `/api/info` from the local server |
| `host_permissions: https://raw.githubusercontent.com/*` | Read `manifest.json` on GitHub `main` to detect updates |
