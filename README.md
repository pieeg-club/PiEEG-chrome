# PiEEG Chrome Extension

Chrome extension (Manifest V3) that monitors your local [PiEEG server](https://github.com/pieeg-club/PiEEG-server) and opens the dashboard with one click.

## Features

- **Status indicator** — checks `http://localhost:1617/api/info` on open; shows green (running), red (offline), or yellow (checking)
- **Server version** displayed when running
- **Open Dashboard** — opens `http://localhost:1617` in a new tab
- **WS port copy** — copies the WebSocket URL (`ws://localhost:1616`) to clipboard
- **Configurable port** — change the HTTP port in the settings row (persisted via `chrome.storage.sync`)

## Load in Chrome

1. Generate icons (one-time):
   ```bash
   node create-icons.js
   ```

2. Open Chrome and go to `chrome://extensions`

3. Enable **Developer mode** (top-right toggle)

4. Click **Load unpacked** and select the `PiEEG-chrome/` folder

5. The PiEEG icon will appear in the toolbar (pin it from the puzzle-piece menu)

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
| `host_permissions: http://localhost/*` | Fetch `/api/info` from the local server |
