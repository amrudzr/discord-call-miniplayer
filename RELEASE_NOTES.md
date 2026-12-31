# Discord Call Miniplayer v2.5.0

Rilis **v2.5.0** membawa **redesign UI panel Settings bergaya Discord Desktop**, **prioritas Nickname & atribusi kamera sendiri**, **audio-only crossfade rotator**, **perbaikan bug drag DPI scaling & global shortcut scoping**, serta **optimasi performa besar-besaran** (0 DOM scan saat idle, single-active WebRTC sender, dan compiled native C# helper Virtual Desktop).

## Instalasi / Update (1 Baris di PowerShell)

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Untuk instalasi lokal / developer (jika sudah ≥ v2.4.0, aktif instan tanpa restart Discord):

```powershell
git pull; npm run reload
```

Atau unduh arsip **`discord-call-miniplayer-v2.5.0.zip`** pada aset rilis di bawah, ekstrak, lalu jalankan `npm run inject`.

## Uninstall (Penghapusan)

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

## What's New in v2.5.0

- **Redesign UI Panel Settings (`⚙`) & Audio Mode** — Kartu pengaturan dua baris dengan custom thin slider **Opacity** (`100%` default solid), toggle switch **All Desktops** (`#23a55a`), daftar shortcut terkelompok dengan keycap `#111214` bebas tabrakan resize grip, fokus keyboard `:focus-visible`, dan `prefers-reduced-motion`; mode audio menampilkan crossfade `[📶 08:23]` ⇄ nama di kiri atas dengan palet tombol asli Discord.
- **Ukuran Awal Tercompact (`220×184` / `220×78`) & Atribusi Nama Akurat** — Memprioritaskan **Nickname** teman/server (`RelationshipStore`/`GuildMemberStore`) dan menampilkan username Anda sendiri ketika melihat kamera sendiri.
- **Bugfix Kritis (`BUG-01..05`)** — Menghilangkan pembesaran window saat drag pada Windows Fractional DPI (`125%`/`150%`), membatasi 7 call shortcut hanya aktif saat berada di dalam call, menjaga cleanup track async & stabilitas hot-reload.
- **Lonjakan Performa (`PERF-01..05`)** — Idle fast-path berbasis Flux store (0 `querySelectorAll`), single-active WebRTC sender (`active: false` standby + adaptif 30/60 fps), dynamic `backgroundThrottling`, `15s` lazy destroy saat tersembunyi manual, dan helper C# terkompilasi `pin-helper-<hash>.exe`.
