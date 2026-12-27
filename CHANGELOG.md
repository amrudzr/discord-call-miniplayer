# Changelog

All notable changes to **Discord Call Miniplayer** are documented in this file.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) dan [Semantic Versioning](https://semver.org/).

## [2.3.1] - 2026-12-27

### Fixed
- **Windows PowerShell 5.1 `irm ... | iex` ParserError**: Menghapus blok `param(...)` dengan sub-ekspresi `$(if ...)` dari `install.ps1` & `uninstall.ps1` serta membungkus seluruh logika di dalam scriptblock `& { ... }` agar kompatibel penuh dengan `Invoke-Expression` di Windows PowerShell 5.1 tanpa membocorkan variabel/error preference ke sesi terminal pengguna.
- **CI Regression Check**: Menambahkan validasi Windows PowerShell 5.1 `iex`-context pada `.github/workflows/ci.yml`.

## [2.3.0] - 2026-12-27

### Added
- **Top-Center Horizontal Drag Handle (`⋯`)**: Tombol titik tiga dipindah ke bagian tengah paling atas miniplayer dalam orientasi horizontal.
- **Corner Resize Handle (`⌟`)**: Menambahkan pegangan resize di pojok kanan bawah untuk memperlebar/mengecilkan ukuran miniplayer (`customWidth` `220–720px`, `customVideoHeight` `96–460px`), plus klik 2x untuk reset ukuran.

### Fixed
- **Bug Window Membesar Saat Hold Drag**: Memperbaiki bug Windows High-DPI pada `win.setPosition()` dengan delta-check dan penguncian `setMinimumSize` / `setMaximumSize` + `setBounds()` selama drag.
- **Sinkronisasi Video Real-Time**: Menyetel `backgroundThrottling: false` pada miniplayer dan main window Discord selama call, menggunakan live `MediaStreamTrack` langsung (tanpa `.clone()`), menghapus mutasi `a=fmtp` SDP sebelum `setLocalDescription`, memakai `b=AS:15000` pada `setRemoteDescription`, `maintain-framerate`, serta `jitterBufferTarget = 0` dan `playoutDelayHint = 0` di penerima.

## [2.2.0] - 2026-12-27

### Added
- **Compact Video Mode** (`256×204`): Live video lawan kini tetap tampil saat mode Compact aktif selama ada video call/screen share, lengkap dengan tombol kontrol cepat (`Mute`, `Deafen`, `Camera`, `Leave`) dan ping lawan di pojok kiri atas video.
- **One-Liner Auto-Installer & Uninstaller**: `install.ps1` (mendukung `git clone` dan fallback download ZIP tanpa Git) serta `uninstall.ps1` (pemulihan otomatis dari backup atau strip marker fallback).
- **Dokumentasi GitHub**: `README.md`, `CHANGELOG.md`, `RELEASE_NOTES.md`, `.gitignore`, dan `LICENSE` (MIT).

### Changed
- `package.json` diperbarui ke versi `2.2.0` dengan metadata repository, license, keywords, dan target OS Windows.

## [2.1.0] - 2026-12-27

### Added
- **Settings Dropdown (⚙)**: `Opacity`, `Self On/Off`, dan `All Desk` disembunyikan ke dalam dropdown pengaturan agar tampilan default lebih ringkas.
- **Drag Handle Titik Tiga (`⋮`)**: Memindahkan area drag window khusus ke tombol titik tiga dengan kursor tangan (`grab` / `grabbing`).
- **High-Quality Video Sync**: Menggunakan `video.srcObject` track `clone()` (fallback `captureStream(60)`), `maintain-resolution`, SDP localhost bitrate tinggi (`8–12 Mbps`), `playoutDelayHint = 0`, dan pelacakan `videoSignature`.

### Changed
- Indikator **Ping Lawan** dipindahkan dari header ke pojok kiri atas video player (`#videoStage`).

### Removed
- Efek animasi **Audio Spectrum** dihapus dari header.

## [2.0.0] - 2026-12-27

### Added
- **Native Low-Memory Live Video & Screen Share** via local WebRTC loopback (`iceServers: []`, 0 B/s steady-state IPC) dengan switcher `<` / `>` dan toggle `Cover / Contain`.
- **Lazy Window Lifecycle**: Window miniplayer otomatis di-*destroy* 3 detik setelah call selesai (~0 MB RAM saat idle).
- **Indikator Ping WiFi** (hijau / kuning / merah) untuk ping Anda (`RTCConnectionStore.getLastPing()` + hover `... ms`) dan kualitas koneksi lawan bicara (`getVideoPlaybackQuality()`).
- **Kontrol Kamera & Share Screen** dengan ikon SVG dicoret (*slashed*) untuk status Mute, Deafen, Camera, dan Video Panel.
- **Toggle Own Video (`Self On/Off`)** untuk menyembunyikan preview kamera sendiri hanya dari miniplayer tanpa mematikannya ke lawan bicara.
- **9 Custom Global Shortcuts** dengan drawer perekam keybind langsung di miniplayer (hanya unregister shortcut milik ekstensi).
- Pemindahan struktur proyek ke `C:\projects\tools\discord-tools`.

## [1.0.0] - 2026-12-27

### Added
- Rilis awal Electron Custom Injector untuk Discord Desktop (`discord_desktop_core/index.js`) lengkap dengan backup `index.js.bak` dan perintah `inject` / `uninject` / `status`.
- Miniplayer window frameless, transparan, *always-on-top*, mode Compact/Expanded, slider opacity, dan penyimpanan posisi otomatis.
- Dukungan **Windows Virtual Desktops** melalui helper COM native (`scripts/pin-window.ps1`).
- Kontrol dasar call (`Mute`, `Deafen`, `Leave Call`, `Focus Discord`) dan shortcut `Ctrl+Shift+M`.
