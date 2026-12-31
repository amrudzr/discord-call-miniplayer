# Changelog

All notable changes to **Discord Call Miniplayer** are documented in this file.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) dan [Semantic Versioning](https://semver.org/).

## [2.5.0] - 2026-12-31

### Added
- **Prioritas Nickname & Atribusi Kamera Sendiri**:
  - Membaca `RelationshipStore.getNickname()` dan `GuildMemberStore.getNick()` serta React Fiber `participant` pada DOM `tile_` agar nama teman/server selalu memprioritaskan **Nickname**, sebelum fallback ke display name/username.
  - Kamera sendiri kini tersedia di switcher setelah stream lawan dan selalu menampilkan display name/username Anda sendiri (`isOwn: true`), sementara Share Screen lokal tetap dikecualikan.
- **Audio-Only Top-Left Rotator & Discord Color Fidelity**: Menambahkan crossfade otomatis antara indikator `[📶 08:23]` (tanpa badge pembungkus) dan nama user/channel di pojok kiri atas saat mode audio-only, serta menyelaraskan warna tombol aktif/inaktif/translucent danger agar persis seperti Discord Desktop.
- **Auto-Fit Drawer (`ARCH-01`) & Schema Validation (`ARCH-02`)**: Menambahkan `ResizeObserver` (`SYNC_CONTENT_HEIGHT`) agar tinggi window menyesuaikan otomatis saat drawer Settings/More dibuka, serta endpoint `UPDATE_SETTING` / `QUERY_FEATURE` (`videoStats`).
- **Benchmark & Suite Pengujian Baru**: Menambahkan `scripts/benchmark.js` dan `tests/bugfixes-and-performance.test.js` (total **33 unit test**).

### Changed
- **Redesign Panel Settings & Shortcuts (`⚙`)**:
  - Memisahkan `Opacity` (custom thin slider `4px` dengan track fill presisi) dan `All Desktops` (toggle switch hijau `#23a55a` native Discord) ke dalam kartu pengaturan `.settings-card`.
  - Mengelompokkan daftar shortcut **Call** dan **Miniplayer** dengan divider, row hover, recessed `#111214` keycap rata kanan, simbol panah ringkas (`Ctrl+Alt+→`), teks seragam Bahasa Inggris, ruang aman bawah (`padding-bottom: 13px`) bebas tabrakan `.resize-handle`, serta dukungan aksesibilitas `:focus-visible` dan `@media (prefers-reduced-motion: reduce)`.
- **Ukuran Launch Tercompact & Opacity 100%**: Menjadikan `220×184` (video) dan `220×78` (audio-only) sebagai ukuran awal default setiap peluncuran dengan `DEFAULT_CONFIG.opacity = 1`.
- **Dynamic In-Call Shortcut Scoping (`BUG-03`)**: 7 shortcut call (`Ctrl+Alt+M/D/V/G/H/Right/L`) kini hanya didaftarkan selama berada di dalam call, sedangkan `Ctrl+Shift+M` tetap aktif sepanjang waktu.

### Fixed
- **Bug Window Membesar Saat Drag pada Windows Fractional DPI (`BUG-04`)**: Mengganti `win.setPosition()` dengan `win.setBounds({ x, y, width, height })` berdimensi terkunci saat drag dan `display-removed` / `display-metrics-changed`, plus cleanup `lostpointercapture`.
- **Lifecycle, Async Leak & Hot-Reload Reliability (`BUG-01`, `BUG-02`, `BUG-05`)**: Menambahkan self-healing `senderActive` saat track berhenti, cleanup `clonedTracks` ketika `startVideo` dibatalkan di tengah jalan, serta filter `mtimeMs` dan pelestarian `manuallyHidden`/`selectedVideoIndex` saat hot-reload.
- **Misclassification Kamera Lawan**: Menghapus pengecekan `track.getSettings().deviceId` yang memicu false-positive pada stream remote di Electron dan menggunakan inspeksi outer `[class*="tile_"]` + Fiber participant.

### Performance
- **Single-Active WebRTC Sender (`PERF-01`, `PERF-02`)**: Stream non-aktif dijeda (`encodings[0].active = false` + `<video>.pause()`), bitrate adaptif `30 fps` / `60 fps` (hingga `10 Mbps`), guard `signalingInFlight`, dan `userGesture = false` pada read poll.
- **O(1) Idle Fast-Path & Cache (`PERF-03`, `PERF-04`, `PERF-05`)**: Fast-path idle via Flux `SelectedChannelStore` / `MediaEngineStore` (0 query DOM), `WeakMap` cache untuk metadata video, adaptive polling 4-tier, dynamic `backgroundThrottling`, `15s` lazy destroy saat hidden manual, dirty-checked DOM mutations, rAF opacity throttle, dan compiled native C# helper `pin-helper-<hash>.exe` (~`7 ms` lookup).

## [2.4.0] - 2026-12-28

### Added
- **Hot-Reload Update Tanpa Restart Discord**: Memisahkan supervisor permanen (`src/main/index.js`) dari controller reloadable (`src/main/controller.js`) dengan watcher `.reload-trigger` (`fs.watch`, 0% CPU idle), plus perintah `npm run reload` (`scripts/reload.js`) dan integrasi otomatis di `install.ps1`.
- **Dokumentasi & Paket Rilis**: Menyederhanakan `README.md` dalam Bahasa Indonesia penuh dengan badge lengkap (*Release*, *Downloads*, *Stars*, *CI*, *License*, *Windows*, *Zero Dependencies*), panduan lengkap **Instalasi**, **Update**, dan **Delete / Uninstall**, demo sinematik baru tanpa teks overlay (`docs/assets/demo.gif`), serta lampiran arsip rilis `discord-call-miniplayer-v2.4.0.zip`.
- **Instant Custom CSS Ping Tooltips**: Mengganti native `title` dengan `data-tooltip` CSS yang tampil instan saat hover meskipun window miniplayer sedang unfocused.
- **Kontrak Keamanan & Modul Geometri Murni**: Menambahkan `src/shared/ipc-contract.js` (whitelist aksi, validator shortcut bermodifier, sanitizer SDP/ICE `sessionId`) dan `src/main/window-geometry.js` (bebas Electron, tercakup unit test).
- **Resolusi Nama User DM Asli**: Menambahkan pembacaan `SelectedChannelStore`, `ChannelStore`, dan `UserStore` di `discord-bridge.js` sehingga call DM 1-on-1 selalu menampilkan nama user lawan sebenarnya (bukan `"Direct Messages"` maupun `"Stream 1/2"`).

### Changed
- **Pure Compact Mode**: Menghapus tombol & logika toggle Compact/Expanded; kini miniplayer beroperasi dalam 1 mode tunggal (`264×214` video, `292×78` audio-only).
- **Top Bar Lebih Lega & Nyaman Diklik**: Tombol drag titik tiga (`⋯`) di tengah atas sejajar horizontal dengan **`[⚙ Setting]` · `[↗ Buka Discord]` · `[✕ Close]`** (`22×22px`, tinggi top bar `24px`).
- **Dropdown Media Titik Tiga Vertikal (`⋮`)**: Menggabungkan **Camera**, **Share Screen**, dan **Video Panel** ke dalam 1 tombol `⋮` yang membuka dropdown inline (`+44px`) lengkap dengan indikator titik hijau saat kamera/screen aktif.
- **Pill Ping & Timer Ultra-Transparan**: Pill **`[📶 08:23]`** di pojok kanan bawah video dibuat ultra-transparan (`rgba(0, 0, 0, 0.14)`, tanpa border) namun tetap tajam terbaca dengan `text-shadow` & `drop-shadow`.
- **Unified Settings & Shortcuts Drawer (`⚙`)**: Menggabungkan **Opacity Slider**, **All Desk**, dan **8 Global Shortcuts** ke dalam satu dropdown pengaturan terpadu.
- **Clean Video-First UI**: Nama user lawan tampil di **pojok kiri atas video saat hover**; teks `Stream 1/2`, tombol `Fill/Fit`, `Self On/Off`, dan ping lawan dihapus; kamera & Share Screen sendiri selalu dikecualikan; chevron `‹` / `›` muncul saat hover khusus jika ada `>1` video lawan, lengkap dengan stream affinity pinning (`preferredVideoKey` + `userSwitched`).
- **Optimasi Performa & Kualitas**: Single-pass cached DOM lookup, `WeakMap` cache untuk klasifikasi video, adaptive polling (`650ms` aktif / `2000ms` idle) tanpa overlap, `saveConfigAsync` atomik non-blocking, timer `1000ms` lifecycle-aware, diffed rendering shortcuts drawer, dan WebRTC `sessionId` + listener `track.ended`.

### Security
- Validasi ketat `event.sender` pada seluruh listener `ipcMain`, token-guarded dispatcher di `discord-bridge.js`, `sandbox: true` + blokir `will-navigate`/`will-attach-webview`/`setWindowOpenHandler`, strict `Content-Security-Policy` di `index.html`, penolakan global shortcut tunggal tanpa modifier, validasi HWND & serialisasi COM di `win-desktop-pin.js` + `FinalReleaseComObject` di `pin-window.ps1`, serta validasi regex `$Repo`/`$Branch` & guard direktori root pada `install.ps1`/`uninstall.ps1`.

### Fixed
- **Eliminasi Delay Video & Glitch Mirror Multi-Stream**:
  - Menambahkan `tuneLoopbackSdp()` pada `src/shared/ipc-contract.js` untuk menyisipkan `b=AS:20000` dan `x-google-min/start/max-bitrate` di seluruh section `m=video` secara valid RFC 4566 agar WebRTC GCC langsung mengirim tanpa pacer queue, serta memprioritaskan codec low-latency (`VP8` / `H264 Baseline`) + `L1T1`.
  - Menggunakan `liveTrack.clone()` dengan `contentHint = 'motion'` (berikut cleanup `.stop()` khusus track clone saat `stopVideo`) dan tiering Active (`12 Mbps / 60 fps`) vs Standby (`800 kbps / 15 fps`) agar tidak terjadi kontensi encoder multi-slot, sambil menjaga switch Next/Prev `0 ms` bebas glitch mirror melalui per-stream `<video>` slot.
  - Memangkas delay negosiasi lewat inline host-ICE gathering (`<= 25 ms`), penundaan penawaran awal hingga `rendererReady`, polling fallback `15 ms`, serta penegakan ulang `jitterBufferTarget = 0` & `playoutDelayHint = 0` di penerima.
- **Bug Share Screen Sendiri Mengambil Alih Kamera Lawan**: `classifyVideoElement()` mendeteksi Share Screen lokal secara deterministik lewat `track.label` Chromium (`screen:`/`window:`), `displaySurface`, tombol `Stop Streaming` tile, dan `UserStore`/`ApplicationStreamingStore`.
- **Pembacaan Ping `RTCConnectionStore`**: Memperbaiki lookup webpack agar mendukung properti ekspor modern dan retry lazy setiap 10 detik, plus fallback scan ancestor DOM.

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
