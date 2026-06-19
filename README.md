<div align="center">

# PiEEG Chrome Extension


**Real-time brain state feedback overlaid on any webpage**
<img width="1497" height="1051" alt="image" src="https://github.com/user-attachments/assets/3135cfe5-6ad0-4397-b076-ffc0c82c7a8f" />
[![License: CC BY-NC 4.0](https://img.shields.io/badge/License-CC%20BY--NC%204.0-lightgrey.svg)](http://creativecommons.org/licenses/by-nc/4.0/)
[![Chrome](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](manifest.json)
[![Platform](https://img.shields.io/badge/platform-PiEEG-c51a4a)](https://pieeg.com)
[![Requires](https://img.shields.io/badge/requires-PiEEG--server-blue)](https://github.com/pieeg-club/PiEEG-server)
[![GitHub stars](https://img.shields.io/github/stars/pieeg-club/PiEEG-chrome?style=social)](https://github.com/pieeg-club/PiEEG-chrome/stargazers)
[![Discord](https://img.shields.io/discord/1059637443548987462?color=5865F2&logo=discord&logoColor=white&label=Discord)](https://discord.gg/neJ45FR6Sv)

Chrome extension (Manifest V3) that streams live EEG from your [PiEEG server](https://github.com/pieeg-club/PiEEG-server) and overlays real-time cognitive state insights on any webpage you visit.

[Prerequisites](#prerequisites) • [Quick Start](#quick-start) • [Features](#features) • [Install](#install) • [Updating](#updating) • [Resources](#resources)

</div>

---

## Prerequisites

**Required:** [**PiEEG-server**](https://github.com/pieeg-club/PiEEG-server) must be running

```bash
# Install and start PiEEG server
curl -sSL https://raw.githubusercontent.com/pieeg-club/PiEEG-server/main/install.sh | bash
pieeg-server          # or: pieeg-server --mock (no hardware)
```

**Optional:** [**PiEEG-agent**](https://github.com/pieeg-club/PiEEG-agent) for AI-powered brain insights

```bash
# Install PiEEG agent (optional)
curl -sSL https://raw.githubusercontent.com/pieeg-club/PiEEG-agent/main/install.sh | bash
pieeg-agent web       # Enables AI chat, pattern training, connectivity analysis
```

**System Flow:**
```
PiEEG Hardware → PiEEG-server → Chrome Extension (this repo)
                      ↓
                PiEEG-agent (optional AI copilot)
```

## What This Extension Does

This extension transforms any webpage into a **brain-aware interface**:

- 🧠 **Brain Insights Overlay** — Draggable HUD showing real-time cognitive state (engagement, workload, fatigue, calm) with metrics
- 🤖 **Neural Feedback Assistant** — AI-powered chat copilot that understands your live brain signals (requires [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent))
  - Natural language conversations about your brain state ("am I focused?", "how's my signal quality?")
  - Live brain state visualization (Focus, Calm, Engagement, Workload bars)
  - Pattern training guidance and signal analysis
  - Draggable glass morphism UI panel
- 📊 **Live Signal Quality** — Confidence badges, trend indicators, and animated waveforms driven by your brain data
- 🎯 **Context-Aware** — Works on YouTube, docs, games, code editors — see your mental state while doing *anything*
- 📖 **Scientifically Honest** — All indices are ratio-based (β/(α+θ), θ/α, etc.), normalized to *your* session baseline, with full citations
- 🟢 **Server Status** — Toolbar icon shows PiEEG server state at a glance
- 🚀 **Quick Dashboard Access** — One-click to `localhost:1617` for detailed analysis
- 📋 **WebSocket URL Copy** — For custom integrations and apps
- 🔄 **Auto-Update Notifications** — Know when new features arrive

The actual EEG streaming and signal processing happens in [PiEEG-server](https://github.com/pieeg-club/PiEEG-server). Optional AI-powered insights come from [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent). This extension brings your brain data into your browser, on every tab.

## Features

- **Status indicator** — checks `http://localhost:1617/api/info` on open; shows green (running), red (offline), or yellow (checking)
- **Server version** displayed when running
- **Open Dashboard** — opens `http://localhost:1617` in a new tab
- **WS port copy** — copies the WebSocket URL (`ws://localhost:1616`) to clipboard
- **Configurable port** — change the HTTP port in the settings row (persisted via `chrome.storage.sync`)
- **Brain Insights overlay** — an on-page glass HUD that turns live band power into honest, real-time cognitive-state estimates (cognitive load, engagement, fatigue, calm), a plain-language read-out, a signal-quality + confidence badge, and an animated data-driven waveform. Toggle it from the popup; drag it anywhere; expand **Method & raw signals** for the raw bands, index values, and caveats
  - **Enhanced with [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent)**: Add natural language chat ("am I focused?"), train custom mental state patterns, analyze connectivity, and get AI-powered neuroscience insights
- **Neural Feedback Assistant** — AI-powered chat copilot overlay (requires [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent) running on port 8000)
  - **Natural language interface** — Ask questions about your brain state in plain English
  - **Live brain state bars** — Real-time visualization of Focus, Calm, Engagement, and Workload levels
  - **Pattern training guidance** — Interactive training for custom mental state detectors
  - **Signal quality insights** — Understand which channels are noisy or disconnected
  - **Connectivity analysis** — Explore cross-channel coupling patterns
  - **Draggable & minimizable** — Glass morphism UI panel that stays out of your way
  - **WebSocket streaming** — Live updates via `ws://localhost:8000/ws/chat` and `ws://localhost:8000/ws/live`
- **Update checker** — compares the running version against GitHub `main`; shows a toolbar badge + in-popup banner with a one-click reload when an update is available

### How Brain Insights stays honest

The overlay never claims absolute or clinical readings. It derives four ratio-based indices that are well established in the EEG literature and normalises each against an **adaptive within-session baseline** (EWMA z-score → logistic), so every level is *relative to your own recent activity*:

| Index | Formula | Reference |
|-------|---------|-----------|
| Engagement | β / (α + θ) | Pope, Bogart & Bartolome (1995) |
| Workload | θ / α | Gevins et al. (1997); Holm (2009) |
| Fatigue | (θ + α) / β | Eoh, Chung & Kim (2005); Jap (2009) |
| Calm | α / total power | alpha relative power (Pfurtscheller & Lopes da Silva, 1999) |

Confidence reflects baseline coverage and live signal stability (coefficient of variation of total power); trends compare a fast vs slow EMA with a deadband to avoid jitter. All formulas and caveats are shown in the overlay's expandable details panel.

## Quick Start

**Complete setup in 3 steps:**

### 1. Install PiEEG Server

```bash
curl -sSL https://raw.githubusercontent.com/pieeg-club/PiEEG-server/main/install.sh | bash
pieeg-server          # starts server at http://localhost:1617
```

### 2. Install Chrome Extension

1. Download or clone this repository:
   ```bash
   git clone https://github.com/pieeg-club/PiEEG-chrome.git
   ```

2. Open Chrome and go to `chrome://extensions`

3. Enable **Developer mode** (top-right toggle)

4. Click **Load unpacked** and select the `PiEEG-chrome` folder

5. The PiEEG icon will appear in the toolbar (pin it from the puzzle-piece menu if needed)

### 3. (Optional) Install PiEEG Agent for AI Insights

The Neural Feedback Assistant requires [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent) to be running:

```bash
curl -sSL https://raw.githubusercontent.com/pieeg-club/PiEEG-agent/main/install.sh | bash
pieeg-agent web       # starts AI copilot at http://localhost:8000
```

Once running, click **"Show Neural Assistant"** in the extension popup to open the chat interface on any webpage.

**Done!** Click the extension icon to check server status and access the dashboard.

## Install

> **Note:** Requires [PiEEG-server](https://github.com/pieeg-club/PiEEG-server) to be running. See [Quick Start](#quick-start) for complete setup.

> **Why not in Chrome Web Store?** This extension monitors `localhost`, which requires developer mode. Chrome Web Store policies don't allow localhost-only extensions.

1. Download or clone this repository:
   ```bash
   git clone https://github.com/pieeg-club/PiEEG-chrome.git
   ```

2. Open Chrome and go to `chrome://extensions`

3. Enable **Developer mode** (top-right toggle)

4. Click **Load unpacked** and select the `PiEEG-chrome` folder

5. The PiEEG icon will appear in the toolbar (pin it from the puzzle-piece menu if needed)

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

| PiEEG-agent (optional) | `8000` |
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
├── chat-assistant.js   # Neural Feedback Assistant overlay (AI copilot)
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

## Resources

| Link | Description |
|------|-------------|
| [PiEEG-server](https://github.com/pieeg-club/PiEEG-server) | **Required** — Real-time EEG streaming platform |
| [PiEEG-agent](https://github.com/pieeg-club/PiEEG-agent) | **Optional** — AI copilot for natural language EEG analysis |
| [PiEEG Hardware](https://pieeg.com) | Open-source EEG shields (8/16 ch) |
| [Documentation](https://docs.pieeg.com) | Full guides, API reference, integration docs |
| [Discord](https://discord.gg/neJ45FR6Sv) | Community support & discussions |

## License

CC BY-NC 4.0
