<div align="center">

<img src="docs/assets/banner.png" alt="Discord Call Miniplayer" width="100%" />

# Discord Call Miniplayer

**Answer calls, stay on video, and control Discord from anywhere — without ever Alt-Tabbing.**

[![Release](https://img.shields.io/github/v/release/amrudzr/discord-call-miniplayer?style=for-the-badge&color=5865F2)](https://github.com/amrudzr/discord-call-miniplayer/releases)
[![Downloads](https://img.shields.io/github/downloads/amrudzr/discord-call-miniplayer/total?style=for-the-badge&color=23a55a&label=Downloads)](https://github.com/amrudzr/discord-call-miniplayer/releases)
[![Stars](https://img.shields.io/github/stars/amrudzr/discord-call-miniplayer?style=for-the-badge&color=f0b232)](https://github.com/amrudzr/discord-call-miniplayer/stargazers)
[![CI](https://img.shields.io/github/actions/workflow/status/amrudzr/discord-call-miniplayer/ci.yml?style=for-the-badge&label=CI)](https://github.com/amrudzr/discord-call-miniplayer/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-23a55a?style=for-the-badge)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows)](https://github.com/amrudzr/discord-call-miniplayer)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-informational?style=for-the-badge)](#why-discord-call-miniplayer)

*A pure compact, always-on-top Picture-in-Picture (PiP) call companion for **Discord Desktop (Windows)** — follows every Virtual Desktop, uses zero external dependencies, and updates live without restarting Discord.*

</div>

---

<div align="center">
  <img src="docs/assets/demo.gif" alt="Discord Call Miniplayer live demo" width="680" />
</div>

---

## Quick Install (1 Line in PowerShell)

Open **PowerShell** on Windows 10 or 11 and run:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

After the first install, **fully quit Discord from the System Tray** (right-click the Discord icon > *Quit Discord*) and reopen it. From then on, future updates apply live in ~1 second with **no restart required**.

> **Requirements:** Windows 10/11, Discord Desktop (`Discord`, `PTB`, or `Canary` — not Web or Microsoft Store), and Node.js >= 18 (`winget install OpenJS.NodeJS.LTS`).

<details>
<summary><b>Manual Install (Git or Release ZIP)</b></summary>

**Via Git:**

```powershell
git clone https://github.com/amrudzr/discord-call-miniplayer.git
cd discord-call-miniplayer
npm run inject
npm run status
```

**Via Release ZIP:**
1. Download the latest `.zip` archive from [Releases](https://github.com/amrudzr/discord-call-miniplayer/releases/latest).
2. Extract the folder, open PowerShell inside it, and run:
   ```powershell
   npm run inject
   ```
3. Fully quit Discord from the System Tray, then reopen it.

</details>

---

## Why Discord Call Miniplayer?

Discord's built-in pop-out window gets buried behind full-screen apps, disappears when you switch Virtual Desktops, and forces you to Alt-Tab every time someone calls. **Discord Call Miniplayer** fixes all three in a native-feeling overlay built for minimal resource usage.

### Key Features

- **Answer Calls Without Opening Discord** *(New in v2.6.0)*
  Automatically pops up without stealing focus (`showInactive`) whenever someone calls you — **both while ringing and after the ring stops while they're still waiting in the DM**, even if you're viewing Friends or another server. Answer with **Voice**, answer with **Video**, or **Decline** in one click, with instant visual feedback and double-click protection.
- **Ultra-Fast Background Join** *(New in v2.6.0)*
  Temporarily unthrottles Chromium's background renderer before clicking Join, pairs coalesced `MutationObserver` watchers with a `35ms`/`100ms` join-burst poll, and caches targets in `O(1)` — cutting DM-to-Join reaction time from `150–1,000 ms` down to **`~41 ms`** and in-call transition down to **`~135 ms`**.
- **Pure Compact PiP (`220×184` Video · `220×78` Audio)**
  Launches at its tightest footprint with **100% solid** default opacity and resizes smoothly from `220px` to `720px` via the bottom-right grip (double-click to reset). In audio-only mode, ping & call duration (`📶 08:23`) crossfade smoothly with the peer/channel name in the top-left corner.
- **Discord-Native Controls & Icon-Only Media Drawer (`⋮`)**
  Authentic Discord color states for **Mute**, **Deafen**, **Leave**, and the compact **`⋮` media card** (**Camera**, **Screen Share**, and **Video Panel** toggle) — translucent red when muted/deafened and translucent green when camera or screen share is active.
- **Nickname-First Video & Multi-Stream Switcher**
  Prioritizes Friend and Server **Nicknames** (`RelationshipStore` / `GuildMemberStore`), displays your own name when viewing your camera, excludes local screen share, shows hover chevrons **`‹` / `›`** for multiple peers, and keeps an ultra-transparent ping + timer overlay with an instant `My Ping: XX ms` CSS tooltip.
- **Always-on-Top Across All Windows Virtual Desktops**
  Powered by a compiled native C# COM helper (`IVirtualDesktopPinnedApps`) so the miniplayer stays pinned as you switch desktops with `Win + Ctrl + Left/Right`.
- **Zero-Restart Hot-Reload**
  Update straight from PowerShell or `npm run reload` — changes apply live in ~1 second without dropping your call.
- **Built for Performance, Privacy & Minimal RAM**
  | Metric | Result |
  | :--- | :--- |
  | Runtime npm dependencies | **`0`** |
  | Idle DOM queries (Flux fast-path) | **`0`** |
  | Background DM-to-Join click reaction | **`~41 ms`** |
  | Miniplayer renderer when idle | **Destroyed after `3s`** (`~0 MB` RAM; `15s` when manually hidden) |
  | Video transport | **Local WebRTC loopback** (`iceServers: []`, single-active adaptive 30/60 fps) |
  | Automated test suite | **`34 / 34` passing** |

---

## Update

Update live in ~1 second **without restarting Discord** (on v2.4.0+):

```powershell
# Standard install (1 line in PowerShell)
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex

# Local / developer install
git pull; npm run reload
```

> **Note:** After a major Discord auto-update replaces `discord_desktop_core`, re-run the 1-line install command above (or `npm run inject`), then fully quit and reopen Discord once.

---

## Uninstall

Remove the extension completely, restore Discord's original `index.js` from backup (`.bak`), and delete `%LOCALAPPDATA%\discord-call-miniplayer`:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

From a local clone:

```powershell
npm run uninject
```

*(Optional)* Remove saved window position, size, and opacity settings:

```powershell
Remove-Item -Path "$env:APPDATA\discord-call-miniplayer" -Recurse -Force -ErrorAction SilentlyContinue
```

Fully quit Discord from the System Tray and reopen it to finish removing the extension.

---

## Safe, Local & Reversible

<details>
<summary><b>Will this modify Discord binaries or touch my account?</b></summary>

- **No binary patching:** The installer only adds a small bootstrap loader to `discord_desktop_core/index.js`, never modifies `core.asar`, and always saves an `index.js.bak` backup.
- **100% local & sandboxed:** Runs strictly on your machine with `sandbox: true`, strict Content-Security-Policy, IPC sender guards, token-guarded bridge calls, zero outbound network requests, and zero token scraping.
- **Fully reversible:** One PowerShell command restores the original file and cleans up the install folder.
- Because any client extension runs outside the official Discord Desktop app, please use it at your own discretion.

</details>

<details>
<summary><b>Miniplayer didn't appear after installing?</b></summary>

Make sure you **fully quit Discord** (right-click the Discord icon in the System Tray > *Quit Discord*, not just closing the window with `X`), then reopen it. Check injection status with:

```powershell
cd "$env:LOCALAPPDATA\discord-call-miniplayer"
npm run status
```

</details>

<details>
<summary><b>How do I reset saved window position, size, or opacity?</b></summary>

Delete `%APPDATA%\discord-call-miniplayer\config.json` and reopen Discord (or double-click the bottom-right resize grip to reset size only).

</details>

---

## Contributing

Bug reports, feature ideas, and pull requests are welcome! See [CHANGELOG.md](CHANGELOG.md), read [CONTRIBUTING.md](CONTRIBUTING.md), or open an [Issue](https://github.com/amrudzr/discord-call-miniplayer/issues).

## License

Released under the [MIT License](LICENSE).
