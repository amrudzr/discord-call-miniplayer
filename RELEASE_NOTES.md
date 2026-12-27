# Discord Call Miniplayer v2.4.0

Rilis **v2.4.0** menghadirkan **Pure Compact Mode**, **dropdown media titik tiga vertikal (`⋮`)**, **Hot-Reload Update tanpa restart Discord**, desain **video-first ultra-bersih**, perbaikan nama user DM asli, perbaikan bug Share Screen sendiri, instant CSS ping tooltip, pengerasan keamanan & optimasi performa menyeluruh, serta dokumentasi `README.md` & video demo baru tanpa teks overlay.

## Instalasi / Update (1 Baris di PowerShell)

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Untuk instalasi lokal / developer:

```powershell
git pull; npm run reload
```

Atau unduh arsip **`discord-call-miniplayer-v2.4.0.zip`** pada aset rilis di bawah, ekstrak, lalu jalankan `npm run inject`.

> **Catatan migrasi dari ≤ v2.3.1:** Diperlukan 1× restart penuh Discord terakhir agar supervisor hot-reload aktif. Setelah itu, seluruh update ekstensi berikutnya otomatis aktif dalam ~1 detik tanpa memutus panggilan.

## Uninstall (Penghapusan)

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

## What's New in v2.4.0

- **Pure Compact Mode & Top Bar Lebih Besar** — Menghapus toggle Compact/Expanded (`264×214` video, `292×78` audio-only); tombol top bar **`[⚙ Setting]` · `[↗ Buka Discord]` · `[✕ Close]`** (`22×22px`) sejajar `⋯`.
- **Dropdown Media `⋮` & Unified Settings `⚙`** — 4 tombol utama (`Mute`, `Deafen`, `⋮`, `Leave`) dengan Camera/Share Screen/Video Panel di dalam dropdown `⋮`; Opacity, All Desk, dan 8 Global Shortcuts di dalam dropdown `⚙`.
- **Video-First Ultra-Bersih** — Nama user DM asli (bukan `"Direct Messages"` / `"Stream 1/2"`) muncul di pojok kiri atas video saat hover; pill **`[📶 08:23]`** di pojok kanan bawah video dibuat ultra-transparan namun tetap tajam terbaca (`My Ping: XX ms` saat hover).
- **100% Fokus Video Lawan & Hot-Reload** — Kamera & Share Screen lokal otomatis dikecualikan dengan stream pinning, dan supervisor hot-reload menerapkan update otomatis tanpa restart Discord.
- **README, Badges & Demo Baru** — Badge lengkap (*Release*, *Downloads*, *Stars*, *CI*, *License*, *Windows*, *Zero Dependencies*), panduan lengkap Instalasi/Update/Delete, demo sinematik `ui-video-showcase` tanpa teks overlay, dan lampiran arsip `.zip` rilis.
