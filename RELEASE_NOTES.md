# Discord Call Miniplayer v2.6.0

**v2.6.0** lets you **answer incoming and waiting DM calls without ever opening Discord**, cuts background join latency dramatically, refines the **`⋮` icon-only media drawer** with authentic Discord colors, and brings **100% English documentation** across the entire repository.

## Install / Update (1 Line in PowerShell)

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Local / developer install (live hot-reload on v2.4.0+ — no Discord restart needed):

```powershell
git pull; npm run reload
```

Or download **`discord-call-miniplayer-v2.6.0.zip`** below, extract it, and run `npm run inject`.

## Uninstall

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

## What's New in v2.6.0

- **Incoming & Ongoing DM Call Receiver** — Miniplayer pops up non-intrusively (`showInactive`) for incoming calls **and** ongoing calls after ringing stops — even when Discord is on Friends or another server. Answer with **Voice**, answer with **Video**, or **Decline** in one click, with instant optimistic `.joining` feedback and double-click protection.
- **Ultra-Fast Background Join** — Temporarily unthrottles Chromium's background renderer before clicking Join, replaces fixed polling timers with coalesced `MutationObserver` watchers (`16ms`), adds `35ms`/`100ms` join-burst polling, bypasses idle scan TTL during join (`joinFastScanUntil`), and caches incoming targets in `O(1)`.
  - DM-to-Join reaction: `150 ms → ~41 ms` (`-72.7%`, avoiding `~1,000 ms` minimized stalls)
  - Join-to-Camera auto-enable: `500 ms → ~167 ms` (`-66.6%`)
  - Transition to `inCall: true`: `500–2,500+ ms → ~135 ms` (`-73%` to `-94.6%`)
- **Icon-Only Media Drawer (`⋮`) & Discord Color Polish** — Grouped **Camera**, **Screen Share**, and **Video Panel** into a clean `.surface-card.more-card` without drawer divider lines, featuring translucent Discord green active states (`rgba(35, 165, 90, 0.22)` / `#4ee48a`).
- **Full English Repository Localization** — Updated `README.md`, `CHANGELOG.md`, `RELEASE_NOTES.md`, `CONTRIBUTING.md`, GitHub issue templates, PowerShell installer/uninstaller messages, CLI output, and remaining HTML tooltips to clean English.
