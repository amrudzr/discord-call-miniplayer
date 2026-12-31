# Contributing to Discord Call Miniplayer

Thanks for your interest in contributing! Here is a quick guide to getting started locally.

## Local Setup

1. Make sure **Windows 10/11**, **Node.js >= 18**, and **Discord Desktop** are installed.
2. Fork and clone this repository:
   ```powershell
   git clone https://github.com/amrudzr/discord-call-miniplayer.git
   cd discord-call-miniplayer
   ```
3. Inject the extension from your local checkout into Discord:
   ```powershell
   npm run inject
   npm run status
   ```
4. Fully quit Discord from the System Tray and reopen it once. After that, apply changes live without restarting Discord:
   ```powershell
   npm run reload
   ```

## Project Structure

```text
discord-call-miniplayer/
├── install.ps1                        # One-liner installer & updater (git clone / ZIP fallback)
├── uninstall.ps1                      # One-liner uninstaller & backup restoration
├── scripts/
│   ├── benchmark.js                   # Deterministic performance benchmark suite
│   ├── injector.js                    # CLI inject / uninject / status for discord_desktop_core
│   ├── pin-window.ps1                 # Win32 COM Virtual Desktop helper (C# source)
│   └── reload.js                      # Live hot-reload trigger CLI
├── src/
│   ├── main/
│   │   ├── config.js                  # Atomic config.json management & sanitization
│   │   ├── controller.js              # Reloadable controller, IPC, polling & join-burst logic
│   │   ├── index.js                   # Permanent supervisor entry point & .reload-trigger watcher
│   │   ├── miniplayer-window.js       # BrowserWindow lifecycle, DPI-safe drag & resize
│   │   ├── win-desktop-pin.js         # Native compiled C# pin-helper bridge (PS1 fallback)
│   │   └── window-geometry.js         # Pure Electron-free layout & dimension math
│   ├── miniplayer/
│   │   ├── index.html                 # Miniplayer markup & strict CSP
│   │   ├── preload.js                 # Sandboxed contextBridge IPC API
│   │   ├── renderer.js                # WebRTC receiver, drag/resize & UI state
│   │   └── styles.css                 # Discord-native dark UI styling
│   ├── renderer/
│   │   └── discord-bridge.js          # Discord DOM/Flux observer, incoming calls & WebRTC sender
│   └── shared/
│       └── ipc-contract.js            # Shared IPC whitelist, sanitizers & SDP tuning
└── tests/
    ├── bugfixes-and-performance.test.js
    ├── config.test.js
    └── injector.test.js
```

## Running Tests

Before opening a pull request, make sure all syntax checks and unit tests pass:

```powershell
npm test
Get-ChildItem -Recurse -Filter *.js | Where-Object { $_.FullName -notmatch '\\node_modules\\' } | ForEach-Object { node --check $_.FullName }
```

## Pull Request Guidelines

- Keep **zero external runtime dependencies** so installs stay lightweight and fast.
- Preserve lazy lifecycles — avoid heavy polling or timers while idle.
- Add unit tests under `tests/` for new configuration, geometry, bridge, or injector logic.
- Keep `install.ps1` and `uninstall.ps1` **pure ASCII without UTF-8 BOM** for Windows PowerShell 5.1 `irm | iex` compatibility.
