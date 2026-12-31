<div align="center">

<img src="docs/assets/banner.png" alt="Discord Call Miniplayer" width="100%" />

# Discord Call Miniplayer

**Pure Compact · Always-on-Top · Real-Time Native WebRTC · Hot-Reload · All Windows Virtual Desktops**

[![Release](https://img.shields.io/github/v/release/amrudzr/discord-call-miniplayer?style=for-the-badge&color=5865F2)](https://github.com/amrudzr/discord-call-miniplayer/releases)
[![Downloads](https://img.shields.io/github/downloads/amrudzr/discord-call-miniplayer/total?style=for-the-badge&color=23a55a&label=Downloads)](https://github.com/amrudzr/discord-call-miniplayer/releases)
[![Stars](https://img.shields.io/github/stars/amrudzr/discord-call-miniplayer?style=for-the-badge&color=f0b232)](https://github.com/amrudzr/discord-call-miniplayer/stargazers)
[![CI](https://img.shields.io/github/actions/workflow/status/amrudzr/discord-call-miniplayer/ci.yml?style=for-the-badge&label=CI)](https://github.com/amrudzr/discord-call-miniplayer/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-23a55a?style=for-the-badge)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows)](https://github.com/amrudzr/discord-call-miniplayer)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-informational?style=for-the-badge)](#fitur-utama)

*Miniplayer Picture-in-Picture (PiP) **pure compact** untuk **Discord Desktop (Windows)** — selalu di atas semua jendela, mengikuti Virtual Desktop, hemat memori, dan bisa diperbarui tanpa restart Discord.*

</div>

---

<div align="center">
  <img src="docs/assets/demo.gif" alt="" width="680" />
</div>

---

## Instalasi

### Cara Cepat (1 Baris di PowerShell)

Buka **PowerShell** (Windows 10 / 11) dan jalankan:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Setelah instalasi pertama selesai, **Quit penuh Discord dari System Tray** (klik kanan ikon Discord di pojok kanan bawah > *Quit Discord*), lalu buka kembali. Miniplayer akan muncul otomatis saat Anda bergabung ke *Voice* / *Video Call*.

> **Prasyarat:** Windows 10/11, Discord Desktop (`Discord`, `PTB`, atau `Canary` — bukan versi Web/Microsoft Store), dan Node.js ≥ 18 (`winget install OpenJS.NodeJS.LTS`).

<details>
<summary><b>Instalasi Manual (Git / ZIP Release)</b></summary>

**Via Git:**

```powershell
git clone https://github.com/amrudzr/discord-call-miniplayer.git
cd discord-call-miniplayer
npm run inject
npm run status
```

**Via ZIP Release:**
1. Unduh arsip `.zip` terbaru di halaman [Releases](https://github.com/amrudzr/discord-call-miniplayer/releases/latest).
2. Ekstrak folder, buka PowerShell di dalam folder tersebut, lalu jalankan:
   ```powershell
   npm run inject
   ```
3. Quit penuh Discord dari System Tray, lalu buka kembali.

</details>

---

## Fitur Utama

- **Pure Compact Mode**: Ukuran awal paling ringkas (**`220×184`** video, **`220×78`** audio-only), opacity default **100% solid**, dan tetap bisa di-resize `220–720px` lewat pojok kanan bawah `⌟` (klik 2× untuk reset).
- **Top Bar Bersih & Audio Rotator**: Tombol drag titik tiga (`⋯`) di tengah atas sejajar dengan **`[⚙ Setting]` · `[↗ Buka Discord]` · `[✕ Close]`** (`22×22px`); di mode audio-only, indikator ping + durasi **`[📶 08:23]`** dan nama user/channel bergantian halus (*crossfade*) di pojok kiri atas tanpa badge pembungkus.
- **4 Tombol Utama + Dropdown `⋮`**: **`[🎤 Mute]`**, **`[🎧 Deafen]`**, **`[⋮ More]`** (`Cam`, `Share`, `Video`) dan **`[📞 Leave]`** memakai palet warna asli Discord (merah transparan saat muted/deafened).
- **Identitas Video & Nickname Akurat**:
  - Memprioritaskan **Nickname** teman/server (`RelationshipStore` / `GuildMemberStore`), lalu display name/username.
  - Menampilkan **username Anda sendiri** saat berpindah ke kamera sendiri dan nama lawan pada stream lawan, sedangkan Share Screen lokal otomatis dikecualikan.
  - **Pill ping & timer (`[📶 08:23]`) ultra-transparan** di pojok kanan bawah video dengan tooltip CSS instan `My Ping: XX ms`.
  - Chevron **`‹` / `›`** muncul saat hover jika ada `>1` stream video.
- **Hot-Reload Tanpa Restart Discord**: Mulai **v2.4.0**, update ekstensi berikutnya otomatis aktif dalam ~1 detik tanpa memutus panggilan.
- **Always-on-Top & All Windows Virtual Desktops**: Menggunakan helper COM native compiled C# (`pin-helper-<hash>.exe`) dengan `IVirtualDesktopPinnedApps` agar tetap ikut berpindah saat menekan `Win + Ctrl + Left/Right`.
- **Settings & Shortcuts Drawer (`⚙`) Bergaya Discord**: Kartu pengaturan dengan slider **Opacity** (`30%–100%`) custom, toggle switch **All Desktops**, dan **8 Custom Global Shortcuts** terkelompok (7 shortcut call hanya aktif selama sedang di dalam call; `Ctrl+Shift+M` aktif sepanjang waktu).
- **Aman & Hemat Resource**: `sandbox: true`, strict CSP, IPC sender guard, token-guarded bridge, O(1) idle fast-path Flux store, single-active WebRTC encoder (`active: false` standby), adaptive 30/60 fps, dynamic `backgroundThrottling`, lazy window destroy (`3s` idle / `15s` hidden), serta perbaikan drag Windows DPI scaling (`setBounds`).

---

## Default Global Shortcuts

Semua shortcut bisa diubah langsung dari menu **`⚙`** di dalam miniplayer tanpa perlu restart Discord:

| Aksi | Default Shortcut |
| :--- | :--- |
| **Toggle Miniplayer** | `Ctrl+Shift+M` |
| **Mute / Unmute** | `Ctrl+Alt+M` |
| **Deafen / Undeafen** | `Ctrl+Alt+D` |
| **Turn On / Off Camera** | `Ctrl+Alt+V` |
| **Share Screen / Stop** | `Ctrl+Alt+G` |
| **Show / Hide Video Panel** | `Ctrl+Alt+H` |
| **Switch Video Feed** | `Ctrl+Alt+Right` |
| **Leave Call** | `Ctrl+Alt+L` |

---

## Update (Pembaruan)

### Update Otomatis (Hot-Reload Tanpa Restart Discord)

```powershell
# Pengguna umum (1 baris di PowerShell)
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex

# Instalasi lokal / developer
git pull; npm run reload
```

> **Catatan:**
> - **Migrasi dari ≤ v2.3.1:** Diperlukan **1× restart penuh Discord terakhir** agar supervisor hot-reload aktif.
> - **Setelah Discord Auto-Update:** Jika pembaruan Discord menimpa modul inti (`discord_desktop_core`), jalankan ulang perintah `install.ps1` di atas (atau `npm run inject`), lalu Quit penuh & buka kembali Discord.

---

## Delete / Uninstall (Penghapusan)

### Hapus 1 Baris di PowerShell

Menghapus ekstensi sepenuhnya, mengembalikan file `index.js` asli Discord dari backup (`.bak`), dan menghapus folder `%LOCALAPPDATA%\discord-call-miniplayer`:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

### Hapus Manual (CLI)

Dari dalam folder repositori lokal:

```powershell
npm run uninject
```

### Hapus Total Konfigurasi (Opsional)

Jika ingin ikut menghapus seluruh posisi jendela, ukuran, opacity, dan shortcut yang tersimpan:

```powershell
Remove-Item -Path "$env:APPDATA\discord-call-miniplayer" -Recurse -Force -ErrorAction SilentlyContinue
```

Setelah uninstall, **Quit penuh Discord dari System Tray** lalu buka kembali untuk menerapkan.

---

## Troubleshooting

<details>
<summary><b>Miniplayer belum muncul setelah install?</b></summary>

Pastikan Anda sudah melakukan **Quit penuh** (klik kanan ikon Discord di System Tray > *Quit Discord*, bukan sekadar menekan tombol `X`), lalu buka Discord kembali. Cek status injeksi dengan:

```powershell
cd "$env:LOCALAPPDATA\discord-call-miniplayer"
npm run status
```

</details>

<details>
<summary><b>Apakah aman terhadap pembaruan & akun Discord?</b></summary>

- Ekstensi hanya menyisipkan loader bootstrap di `discord_desktop_core/index.js` tanpa memodifikasi binary `core.asar` dan selalu menyimpan cadangan `index.js.bak`.
- Seluruh proses berjalan **100% lokal** di PC Anda — tidak ada permintaan API ilegal, token scraping, ataupun komunikasi jaringan keluar.
- Meski demikian, secara teknis segala bentuk modifikasi client berada di luar client resmi Discord; gunakan atas pertimbangan pribadi Anda.

</details>

<details>
<summary><b>Ingin mereset posisi, ukuran, atau shortcut ke bawaan?</b></summary>

Hapus file konfigurasi di `%APPDATA%\discord-call-miniplayer\config.json` (atau klik **Reset** di dalam menu **`⚙`** khusus untuk shortcut), lalu tekan `Ctrl+Shift+M` atau buka ulang Discord.

</details>

---

## Kontribusi

Kontribusi, laporan bug, dan saran fitur sangat disambut! Lihat [CHANGELOG.md](CHANGELOG.md), baca panduan di [CONTRIBUTING.md](CONTRIBUTING.md), atau buka [Issues](https://github.com/amrudzr/discord-call-miniplayer/issues).

## Lisensi

Dirilis di bawah lisensi [MIT](LICENSE).
