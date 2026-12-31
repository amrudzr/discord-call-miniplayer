# Changelog

All notable changes to **Discord Call Miniplayer** are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [2.6.0] - 2026-12-31

### Added
- **Incoming & Ongoing DM Call Receiver**:
  - Automatically pops up the miniplayer without stealing focus (`showInactive`) when someone calls you — **both while ringing and after ringing stops while the caller is still waiting in the DM**.
  - Detects active `Ongoing Call` / `Ringing` DM entries in the left sidebar even when Discord is on the Friends tab or another server, extracts the caller's name cleanly, and auto-navigates + clicks Join when answered.
  - Adds `#incomingDot` (pulsing green while ringing, solid green when waiting) and `#incomingControlsRow` (**Accept Voice**, **Accept Video**, **Decline** — Decline auto-hides when not ringing, and Video auto-enables camera after joining voice when no dedicated video button is present).
  - Adds optimistic `.joining` UI state (`aria-busy="true"`, auto-reset `3s`) and double-click protection for instant visual confirmation.
- **Full English Repository Localization**: Translated `README.md`, `CHANGELOG.md`, `RELEASE_NOTES.md`, `CONTRIBUTING.md`, GitHub issue templates, installer/uninstaller scripts (`install.ps1`, `uninstall.ps1`), CLI reload messages (`scripts/reload.js`), and remaining HTML tooltips (`src/miniplayer/index.html`, `lang="en"`).

### Changed
- **Icon-Only Media Drawer (`⋮`) & Authentic Active Colors**: Redesigned `.more-drawer` as a clean `.surface-card.more-card` holding three icon-only buttons (**Camera**, **Screen Share**, **Video Panel**), removed `border-top` dividers from both drawers for visual consistency, and styled active Camera/Screen Share buttons in translucent Discord green (`rgba(35, 165, 90, 0.22)` / `#4ee48a`).
- **Streamlined Marketing Documentation**: Refreshed `README.md` around quantified benefits and removed the standalone Shortcuts documentation section.

### Fixed
- **Live Discord 2026 Join Button Matching**: Fixed incoming/waiting call detection to inspect both `aria-label` and visible `textContent` (`Join`, `Join Call`, `Join Voice`, `Accept`, `Answer`, `Gabung`, `Gabung Suara`, etc.) inside scoped call containers, skip disabled buttons, ignore spoofed chat messages (`isInsideChatMessage`), and exclude normal DM header buttons (`Start Voice Call` / `Start Video Call`).
- **Direct Popup & Camera Retention**: Fixed `incomingCallContainer` to match `accept` patterns directly (not just `activeJoin`), and separated `activeNavWatcherCleanup` from `activeCamWatcherCleanup` so transitioning to `inCall: true` never cancels automatic camera activation on Accept Video.

### Performance
- **Low-Latency Voice & Video Call Join**:
  - Unthrottles Discord's background renderer (`setBackgroundThrottling(false)`) **before** dispatching `accept-call` / `accept-call-video` so Chromium never clamps timers to `1,000 ms` while minimized, then restores throttling once connected (if audio-only) or after the burst expires.
  - Adds `joinBurst` polling (`35ms` first check → `100ms` up to 30 ticks) replacing the old `140ms + 650ms` wait.
  - Resets `lastIdleDomScanAt`, `lastCoreIdleScanAt`, and `lastOptionalScanAt` via `invalidateIdleDomCache({ enableJoinFastScan: true })` with a `3.5s` `joinFastScanUntil` window so `inCall: true` is detected immediately instead of stalling up to `2.5s`.
  - Replaces fixed `150ms`/`350ms`/`200ms` polling timers with event-driven `MutationObserver` watchers (coalesced at `16ms`) and caches incoming targets in `cachedIncomingMatch` (`O(1)` lookup, `0` pre-click DOM queries).
  - Measured improvements: DM-to-Join reaction `150 ms → 41 ms` (`-72.7%`, and avoiding `~1,000 ms` minimized stalls), Join-to-Camera `500 ms → 167 ms` (`-66.6%`), and `inCall` UI transition `500–2,500+ ms → 135 ms` (`-73.0%` to `-94.6%`).

## [2.5.0] - 2026-12-31

### Added
- **Nickname Priority & Own Camera Attribution**:
  - Reads `RelationshipStore.getNickname()`, `GuildMemberStore.getNick()`, and React Fiber `participant` metadata on `tile_` elements so friend/server **Nicknames** always take priority over display name/username.
  - Includes your own camera in the switcher after remote streams and accurately labels it with your own display name/username (`isOwn: true`), while continuing to exclude local screen share.
- **Audio-Only Top-Left Rotator & Discord Color Fidelity**: Added a smooth CSS crossfade between `[📶 08:23]` (borderless) and peer/channel name in the top-left corner during audio-only mode, and aligned active/inactive/translucent-danger button colors with Discord Desktop.
- **Auto-Fit Drawer (`ARCH-01`) & Schema Validation (`ARCH-02`)**: Added `ResizeObserver` (`SYNC_CONTENT_HEIGHT`) so the window height adapts automatically when Settings/More drawers open, plus `UPDATE_SETTING` / `QUERY_FEATURE` (`videoStats`) endpoints.
- **Benchmark & Regression Test Suite**: Added `scripts/benchmark.js` and `tests/bugfixes-and-performance.test.js`.

### Changed
- **Settings Panel Redesign (`⚙`)**:
  - Grouped **Opacity** (custom `4px` slider with exact fill track) and **All Desktops** (Discord `#23a55a` toggle switch) inside `.settings-card`.
  - Organized in-app controls with subtle dividers, row hover, recessed `#111214` keycaps, safe bottom clearance (`padding-bottom: 13px`) above `.resize-handle`, `:focus-visible` focus rings, and `@media (prefers-reduced-motion: reduce)`.
- **Compact Launch Footprint & 100% Opacity**: Set `220×184` (video) and `220×78` (audio-only) as the default launch dimensions with `DEFAULT_CONFIG.opacity = 1`.
- **Dynamic In-Call Binding Scoping (`BUG-03`)**: Scoped the 7 call-control bindings to active calls only, leaving the miniplayer toggle active globally.

### Fixed
- **Window Growth During Drag on Windows Fractional DPI (`BUG-04`)**: Replaced `win.setPosition()` with locked-dimension `win.setBounds({ x, y, width, height })` during drag and `display-removed` / `display-metrics-changed`, plus `lostpointercapture` cleanup.
- **Lifecycle, Async Leak & Hot-Reload Reliability (`BUG-01`, `BUG-02`, `BUG-05`)**: Added `senderActive` self-healing when tracks end, `clonedTracks` cleanup when `startVideo` aborts mid-await, `mtimeMs` filtering, and preservation of `manuallyHidden`/`selectedVideoIndex` across hot-reload.
- **Remote Camera Misclassification**: Removed unreliable `track.getSettings().deviceId` checks on remote Electron streams in favor of outer `[class*="tile_"]` + React Fiber participant inspection.

### Performance
- **Single-Active WebRTC Sender (`PERF-01`, `PERF-02`)**: Pauses inactive streams (`encodings[0].active = false` + `<video>.pause()`), adaptive `30 fps` / `60 fps` bitrate (up to `10 Mbps`), `signalingInFlight` guard, and `userGesture = false` on background read polls.
- **O(1) Idle Fast-Path & Native Helper (`PERF-03`, `PERF-04`, `PERF-05`)**: Flux store idle fast-path (`0` DOM queries), `WeakMap` video metadata cache, 4-tier adaptive polling, dynamic `backgroundThrottling`, `15s` lazy destroy on manual hide, dirty-checked DOM writes, rAF opacity throttling, and compiled native C# helper `pin-helper-<hash>.exe`.

## [2.4.0] - 2026-12-28

### Added
- **Zero-Restart Hot-Reload**: Split permanent supervisor (`src/main/index.js`) from reloadable controller (`src/main/controller.js`) with an `fs.watch` `.reload-trigger` watcher (`0%` idle CPU), `npm run reload` (`scripts/reload.js`), and automatic `install.ps1` integration.
- **Documentation & Release Archive**: Added full badges, cinematic `docs/assets/demo.gif`, install/update/uninstall guides, and attached `discord-call-miniplayer-v2.4.0.zip`.
- **Instant Custom CSS Ping Tooltips**: Replaced native `title` tooltips with instant hover CSS `data-tooltip` badges that work even while unfocused.
- **IPC Contract & Pure Geometry Modules**: Added `src/shared/ipc-contract.js` (action whitelist, validator, SDP/ICE `sessionId` sanitizer) and Electron-free `src/main/window-geometry.js`.
- **Real DM Peer Name Resolution**: Reads `SelectedChannelStore`, `ChannelStore`, and `UserStore` so 1-on-1 DM calls display the real peer name instead of `"Direct Messages"` or `"Stream 1/2"`.

### Changed
- **Pure Compact Mode**: Removed Compact/Expanded mode toggling in favor of one unified compact window (`264×214` video, `292×78` audio-only).
- **Roomier Top Bar & `⋮` Media Drawer**: Centered horizontal three-dots drag handle (`⋯`) aligned with `22×22px` top-bar actions; consolidated **Camera**, **Share Screen**, and **Video Panel** into the `⋮` dropdown with an active green dot indicator.
- **Ultra-Transparent Ping & Timer Pill**: Styled `[📶 08:23]` at `rgba(0, 0, 0, 0.14)` with no border and crisp `text-shadow` / `drop-shadow`.
- **Clean Video-First UI**: Shows peer name on hover in top-left corner, removes redundant overlay clutter, excludes own camera & screen share, adds hover chevrons `‹` / `›` with stream affinity pinning (`preferredVideoKey` + `userSwitched`).
- **Performance & Reliability**: Single-pass cached DOM lookup, `WeakMap` video classification cache, adaptive non-overlapping polling, atomic `saveConfigAsync`, lifecycle-aware timer, and WebRTC `sessionId` + `track.ended` handling.

### Security
- Added strict `event.sender` validation across all `ipcMain` handlers, token-guarded bridge dispatcher, `sandbox: true`, navigation/webview blocking, strict Content-Security-Policy, single-key binding rejection, HWND validation & COM serialization (`FinalReleaseComObject`), and regex input/directory guards in `install.ps1` / `uninstall.ps1`.

### Fixed
- **Loopback Video Delay & Multi-Stream Contention**: Added RFC 4566-valid `tuneLoopbackSdp()` (`b=AS:20000` + `x-google-*` bitrate params), low-latency codec prioritization (`VP8` / `H264 Baseline`, `L1T1`), `liveTrack.clone()` with `contentHint = 'motion'`, Active/Standby sender tiering, per-stream `<video>` slots for `0 ms` mirror-free switching, `<= 25 ms` host-ICE gathering, and receiver `jitterBufferTarget = 0` / `playoutDelayHint = 0`.
- **Local Screen Share Takeover**: Deterministic detection via Chromium `track.label` (`screen:`/`window:`), `displaySurface`, tile `Stop Streaming` button, and `UserStore`/`ApplicationStreamingStore`.
- **Ping Readout (`RTCConnectionStore`)**: Updated webpack lookup with 10-second lazy retry and DOM ancestor fallback.

## [2.3.1] - 2026-12-27

### Fixed
- **Windows PowerShell 5.1 `irm ... | iex` ParserError**: Removed `param(...)` sub-expression blocks from `install.ps1` & `uninstall.ps1` and wrapped script logic inside `& { ... }` for safe `Invoke-Expression` execution without leaking session variables.
- **CI Regression Check**: Added Windows PowerShell 5.1 `iex`-context validation to `.github/workflows/ci.yml`.

## [2.3.0] - 2026-12-27

### Added
- **Top-Center Horizontal Drag Handle (`⋯`)**: Moved the drag handle to the top center of the miniplayer.
- **Corner Resize Handle (`⌟`)**: Added bottom-right resize handle (`customWidth` `220–720px`, `customVideoHeight` `96–460px`), plus double-click to reset.

### Fixed
- **Drag Hold Window Growth**: Mitigated Windows High-DPI `win.setPosition()` inflation with delta checks and locked `setMinimumSize` / `setMaximumSize` + `setBounds()`.
- **Real-Time Video Sync**: Disabled `backgroundThrottling` during calls, removed premature SDP `a=fmtp` mutation before `setLocalDescription`, applied `b=AS:15000`, `maintain-framerate`, and zero playout delay hints.

## [2.2.0] - 2026-12-27

### Added
- **Compact Video Mode** (`256×204`): Live peer video inside compact mode with quick controls and peer connection indicator.
- **One-Liner Auto-Installer & Uninstaller**: `install.ps1` (`git clone` + ZIP fallback) and `uninstall.ps1` (automatic backup restore or marker cleanup).
- **GitHub Documentation**: `README.md`, `CHANGELOG.md`, `RELEASE_NOTES.md`, `.gitignore`, and MIT `LICENSE`.

### Changed
- Updated `package.json` to `2.2.0` with repository metadata, license, keywords, and Windows OS target.

## [2.1.0] - 2026-12-27

### Added
- **Settings Dropdown (`⚙`)**: Tucked **Opacity**, **Self On/Off**, and **All Desk** into a compact dropdown drawer.
- **Three-Dots Drag Handle (`⋮`)**: Dedicated grab cursor drag zone.
- **High-Quality Video Sync**: `video.srcObject` track `clone()` (with `captureStream(60)` fallback), `maintain-resolution`, high-bitrate loopback SDP (`8–12 Mbps`), `playoutDelayHint = 0`, and `videoSignature` tracking.

### Changed
- Moved peer ping indicator into the video stage header corner.

### Removed
- Removed header audio spectrum animation.

## [2.0.0] - 2026-12-27

### Added
- **Native Low-Memory Live Video & Screen Share** over local WebRTC loopback (`iceServers: []`, `0 B/s` steady-state IPC) with feed switcher and `Cover / Contain` toggle.
- **Lazy Window Lifecycle**: Automatically destroys the miniplayer window `3s` after a call ends (`~0 MB` RAM when idle).
- **WiFi Ping Indicators** (green/yellow/red) for own ping (`RTCConnectionStore.getLastPing()`) and remote playback quality.
- **Camera & Screen Share Controls** with slashed SVG off-states.
- **Own Video Toggle (`Self On/Off`)** to hide self-preview locally without disabling your camera for others.
- **Customizable Global Controls** drawer directly inside the miniplayer.

## [1.0.0] - 2026-12-27

### Added
- Initial Electron injector for Discord Desktop (`discord_desktop_core/index.js`) with `index.js.bak` backup and `inject` / `uninject` / `status` CLI commands.
- Frameless, transparent, always-on-top miniplayer with Compact/Expanded modes, opacity slider, and saved position.
- **Windows Virtual Desktops** support via native COM helper (`scripts/pin-window.ps1`).
- Core call controls (`Mute`, `Deafen`, `Leave Call`, `Focus Discord`).
