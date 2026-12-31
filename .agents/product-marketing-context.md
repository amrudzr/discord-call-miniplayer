# Product Marketing Context

*Last updated: 2026-12-31*

## Product Overview
**One-liner:** A zero-dependency, always-on-top Call Miniplayer for Discord Desktop on Windows — answer calls, stay on video, and control Discord without ever Alt-Tabbing.
**What it does:** Discord Call Miniplayer is a lightweight, hot-reloadable Picture-in-Picture (PiP) extension that floats over every app and Windows Virtual Desktop. It automatically pops up when someone calls you (even after ringing stops while they wait in the DM), streams live peer video and screen shares via local WebRTC loopback, and packs authentic Discord controls into a tiny `220×78` / `220×184` window.
**Product category:** Discord Desktop utility / Picture-in-Picture call overlay (Windows)
**Product type:** Open-source native Electron extension (zero runtime dependencies)
**Business model:** Free, MIT-licensed open source

## Target Audience
**Primary users:** Windows gamers, software engineers, remote workers, and multitaskers who spend hours in Discord voice/video calls while working in full-screen apps or multiple Windows Virtual Desktops.
**Primary use case:** Staying connected and responsive in Discord calls — answering incoming/waiting calls, toggling mute/deafen/camera/screen share, and keeping peer video visible — without breaking flow to Alt-Tab into Discord.
**Jobs to be done:**
- Answer or decline incoming and waiting DM calls immediately from any window or desktop.
- Keep a tiny, unobtrusive live video feed pinned above games, IDEs, or browsers across every Virtual Desktop.
- Manage call audio and media controls with zero measurable RAM/CPU bloat during idle time.
**Use cases:**
- Full-screen gaming or coding while on a 1-on-1 DM or group video call.
- Working across multiple Windows Virtual Desktops (`Win + Ctrl + Left/Right`) without losing sight of a call.
- Picking up a call after the ringtone fades while the caller is still waiting in the DM room.

## Problems & Pain Points
**Core problem:** Discord's desktop window forces constant Alt-Tabbing to answer calls, check connection ping, toggle mute/camera, or watch a partner's video feed.
**Why alternatives fall short:**
- **Discord's built-in Pop-Out window** gets buried behind other apps unless manually pinned, doesn't follow Windows Virtual Desktops, can't answer incoming/waiting calls, and wastes screen space.
- **Discord Game Overlay** only works in select hooked games and offers no video PiP on productivity apps or multiple desktops.
- **Heavy client mods** introduce external plugin ecosystems, network dependencies, higher RAM overhead, and constant manual restarts on updates.
**What it costs them:** Broken focus during games or deep work, missed calls when Discord is minimized, and unnecessary memory overhead.
**Emotional tension:** Frustration from missing calls or losing context just to click one button, paired with hesitation around installing unofficial client modifications.

## Competitive Landscape
**Direct:** Discord built-in Pop-Out window — falls short because it lacks always-on-top Virtual Desktop pinning, compact `220×78` audio-only chrome, incoming/waiting call receiver controls, and zero-restart hot-reload.
**Secondary:** Discord Game Overlay — falls short because it targets games only, lacks desktop-wide video PiP, and doesn't persist across Virtual Desktops.
**Indirect:** Alt-Tabbing to the full Discord Desktop window — falls short because it interrupts full-screen workflows and hides what you're working on.

## Differentiation
**Key differentiators:**
- **Incoming & Waiting Call Receiver** — pops up non-intrusively (`showInactive`), accepts voice/video or declines without opening Discord, even after ringing stops while the caller is waiting in DM.
- **Low-Latency Background Join** — temporarily unthrottles Chromium's background renderer before clicking Join, pairs coalesced `MutationObserver` watchers with a `35ms`/`100ms` join-burst poll, and delivers instant `0 ms` optimistic UI feedback.
- **Pure Compact Footprint (`220×184` video / `220×78` audio-only)** — solid 100% default opacity, resizable `220–720px`, with an automatic audio-only ping/timer ⇄ name crossfade rotator.
- **Compiled Native Windows Virtual Desktop Pinning** — follows `Win + Ctrl + Left/Right` via a cached C# COM helper (`IVirtualDesktopPinnedApps`).
- **Zero-Restart Hot-Reload & Zero Dependencies** — live updates in ~1 second without dropping your call, with `0` external npm packages.
**How we do it differently:** Everything runs locally inside Discord's Electron runtime via a sandboxed, strict-CSP miniplayer window and a local loopback WebRTC stream (`iceServers: []`).
**Why that's better:** No third-party runtime dependencies, no network traffic or token scraping, near-zero idle memory (`~0 MB` after lazy destroy), and instant reversibility.

## Objections
| Objection | Response |
| :--- | :--- |
| "Will this break my Discord installation?" | It only appends a small bootstrap loader to `discord_desktop_core/index.js` without modifying `core.asar`, saves an automatic `.bak` backup, and restores cleanly with a 1-line uninstaller. |
| "Does it access my account token or send data anywhere?" | No. It runs 100% locally on your PC with zero network requests, zero token scraping, strict CSP, `sandbox: true`, and zero npm dependencies. |
| "Will it slow down my games or eat RAM?" | Idle fast-path uses `0` DOM queries, background throttling stays enabled when not streaming/joining, inactive video tracks pause automatically, and the window destroys itself `3s` after a call ends (or `15s` after manual hide). |

**Anti-persona:** Users looking for Discord Web / Microsoft Store builds, macOS/Linux builds, full-featured theme/plugin marketplaces, or voice-bot/automation tooling.

## Switching Dynamics
**Push:** Missing calls while Discord is minimized; losing video behind full-screen windows; bloated pop-out windows that vanish when switching Virtual Desktops.
**Pull:** Tiny `220×78` / `220×184` always-on-top PiP, 1-click voice/video call answering from any app, instant 1-line PowerShell install, and zero-restart updates.
**Habit:** Muscle memory of Alt-Tabbing to Discord.
**Anxiety:** Fear of modifying the Discord client or hurting game FPS.

## Customer Language
**How they describe the problem:**
- "I hate Alt-Tabbing out of my game just to see who's calling or mute myself."
- "Even after the ring stops, I still want to jump straight into the DM call without opening Discord."
**How they describe us:**
- "Pure compact, native-looking, lightweight Discord PiP."
**Words to use:** instant, compact, lightweight, always-on-top, zero dependencies, local, reversible, hot-reload, no Alt-Tab.
**Words to avoid:** hack, exploit, cheat, bypass, bloatware, "all-in-one suite", undocumented shortcut lists in marketing copy.

## Brand Voice
**Tone:** Crisp, confident, developer-friendly, honest.
**Style:** Benefit-first, scannable, concrete numbers over buzzwords.
**Personality:** Minimalist, fast, trustworthy, native-feeling.

## Proof Points
**Metrics:**
- `0` external runtime npm dependencies
- `220×78` (audio-only) / `220×184` (video) compact launch footprint, resizable `220–720px`
- `0` idle DOM queries on Flux fast-path
- `~41 ms` background DM-to-Join click reaction (down from `150–1,000 ms`)
- `~135 ms` transition to active in-call UI (down from `500–2,500+ ms`)
- `~0 MB` miniplayer renderer RAM after idle destroy (`3s` post-call / `15s` manual hide)
- `34 / 34` automated unit & regression tests passing
**Value themes:**
| Theme | Proof |
| :--- | :--- |
| Never miss or Alt-Tab for a call | Auto-pop non-intrusive incoming & waiting DM call receiver (`showInactive`) with 1-click Voice/Video Accept & Decline |
| Truly lightweight | Zero dependencies, `0` idle DOM queries, single-active adaptive 30/60 fps WebRTC encoder, lazy window destroy |
| Safe & reversible | 100% local execution, automatic `index.js.bak` backup, strict CSP + `sandbox: true`, 1-line uninstaller |

## Goals
**Primary goal:** Drive GitHub visitors to copy and run the 1-line PowerShell installer confidently.
**Conversion action:** Run `install.ps1` (and optionally download the Release ZIP or star the repo).
