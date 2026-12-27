<div align="center">

<img src="docs/assets/banner.png" alt="Discord Call Miniplayer Banner" width="100%" />

# Discord Call Miniplayer

**Always-on-Top · Real-Time Native WebRTC · All Windows Virtual Desktops · ~0 MB Idle RAM**

[![Release](https://img.shields.io/github/v/release/amrudzr/discord-call-miniplayer?style=for-the-badge&color=5865F2)](https://github.com/amrudzr/discord-call-miniplayer/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/amrudzr/discord-call-miniplayer/ci.yml?style=for-the-badge&label=CI)](https://github.com/amrudzr/discord-call-miniplayer/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-23a55a?style=for-the-badge)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows)](https://github.com/amrudzr/discord-call-miniplayer)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-informational?style=for-the-badge)](#arsitektur)

*Ekstensi miniplayer Picture-in-Picture (PiP) melayang untuk aplikasi **Discord Desktop (Windows)** — tetap tampil di atas semua jendela dan mengikuti perpindahan Virtual Desktop tanpa membebani memori.*

</div>

---

## Demo & Tampilan

<div align="center">
  <img src="docs/assets/demo.gif" alt="Discord Call Miniplayer Demo" width="520" />
</div>

<br />

| Video Mode & Hover Switcher | Compact Video Mode (`264×222`) |
| :---: | :---: |
| <img src="docs/assets/preview-video.png" alt="Video Mode" width="380" /> | <img src="docs/assets/preview-compact-video.png" alt="Compact Video Mode" width="380" /> |
| **Dropdown Pengaturan (`⚙`)** | **Custom Global Shortcuts (`⌨`)** |
| <img src="docs/assets/preview-settings.png" alt="Settings Dropdown" width="380" /> | <img src="docs/assets/preview-shortcuts.png" alt="Custom Shortcuts" width="380" /> |

---

## Quick Install (1 Baris di PowerShell)

Buka **PowerShell** (Windows 10 / 11) dan jalankan perintah berikut — tidak butuh Git (otomatis fallback ke arsip ZIP jika Git tidak terpasang):

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Setelah selesai, **Quit penuh Discord dari System Tray** (klik kanan ikon Discord di pojok kanan bawah -> *Quit Discord*), lalu buka kembali Discord. Miniplayer akan muncul otomatis saat Anda bergabung ke Voice / Video Call!

> **Prasyarat:** Windows 10/11, Discord Desktop (`Discord`, `PTB`, atau `Canary` — bukan versi Web/Microsoft Store), dan Node.js ≥ 18 (`winget install OpenJS.NodeJS.LTS`).

<details>
<summary><b>Manual Install (untuk Developer)</b></summary>

```powershell
git clone https://github.com/amrudzr/discord-call-miniplayer.git
cd discord-call-miniplayer
npm run inject
npm run status
```

</details>

---

## Fitur Utama

- **Always-on-Top & All Windows Virtual Desktops** — Menggunakan helper COM native (`IVirtualDesktopPinnedApps`) sehingga jendela miniplayer **benar-benar ikut berpindah** saat Anda menekan `Win + Ctrl + Left/Right`.
- **Real-Time Live Video & Screen Share (1:1 Sync)** — Mengalirkan video langsung via local WebRTC loopback (`srcObject` track langsung, `maintain-framerate`, `b=AS:15000`, `jitterBufferTarget = 0`, `playoutDelayHint = 0`, dan `backgroundThrottling = false` saat call aktif) tanpa encoding base64 lewat IPC dan tanpa menyentuh pipeline audio Discord.
- **Compact Mode dengan Video Lawan** — Saat mode Compact aktif di tengah video call atau screen share, preview video lawan tetap muncul dalam kartu mini (`264×222`). Untuk panggilan suara saja, menyusut menjadi pill horizontal (`292×66`).
- **Lazy Memory Lifecycle (~0 MB Idle RAM)** — Proses renderer miniplayer otomatis di-*destroy* 3 detik setelah panggilan berakhir.
- **Top-Center Drag Handle (`⋯`) & Corner Resize (`⌟`)**:
  - Geser posisi miniplayer lewat tombol **titik tiga horizontal** di tengah atas dengan kursor tangan (`grab` / `grabbing`) yang aman dari bug DPI Windows.
  - Tarik pojok kanan bawah untuk memperlebar atau memperkecil miniplayer (`220–720px`), atau **klik 2x** untuk reset ke ukuran standar.
- **Indikator Ping WiFi (Hijau / Kuning / Merah)**:
  - **Ping Anda** di header (arahkan kursor untuk melihat angka `... ms`).
  - **Kualitas Koneksi Lawan** di pojok kiri atas video player (arahkan kursor untuk melihat status frame/koneksi).
- **Kontrol Lengkap dengan Ikon Dicoret (*Slashed*)**:
  - **Mute / Unmute**, **Deafen / Undeafen**, **Turn On / Off Camera**, **Share Screen / Stop Streaming** (otomatis fokus ke dialog pilih layar Discord), **Show / Hide Video Panel**, **Show / Hide Own Video (`Self On/Off`)** *(kamera Anda hanya disembunyikan di miniplayer, lawan bicara tetap melihat kamera Anda)*, dan **Leave Call**.
- **Dropdown Pengaturan (`⚙`)** — Mengatur **Opacity** (`30%–100%`), **Self On/Off**, dan **All Desk**.

---

## Default Global Shortcuts

Semua shortcut di bawah ini bisa diubah langsung dari tombol **ikon keyboard (`⌨`)** di dalam miniplayer tanpa perlu restart Discord:

| Aksi | Default Shortcut | Fungsi |
| :--- | :--- | :--- |
| **Toggle Miniplayer** | `Ctrl+Shift+M` | Tampilkan / sembunyikan window miniplayer |
| **Mute / Unmute** | `Ctrl+Alt+M` | Toggle mikrofon di Discord |
| **Deafen / Undeafen** | `Ctrl+Alt+D` | Toggle deafen di Discord |
| **Turn On / Off Camera** | `Ctrl+Alt+V` | Nyalakan / matikan kamera di Discord |
| **Share Screen / Stop** | `Ctrl+Alt+G` | Mulai / hentikan Share Screen |
| **Show / Hide Video Panel** | `Ctrl+Alt+H` | Sembunyikan / tampilkan area video di miniplayer |
| **Show / Hide Own Video** | `Ctrl+Alt+O` | Sembunyikan / tampilkan kamera sendiri di miniplayer saja |
| **Switch Video Feed** | `Ctrl+Alt+Right` | Pindah antar kamera / screen share |
| **Leave Call** | `Ctrl+Alt+L` | Putuskan panggilan |

---

## Arsitektur

```mermaid
flowchart LR
    subgraph Discord["Discord Desktop Renderer (discord-bridge.js)"]
        TRACK["Live MediaStreamTrack\n(video.srcObject)"]
        DOM["Buttons &amp; Ping Observer"]
        PC1["Local Sender RTCPeerConnection\n(maintain-framerate · b=AS:15000)"]
        TRACK --> PC1
    end

    subgraph Main["Electron Main Process (index.js)"]
        LIFE["Lazy Window Manager\n(auto-destroy 3s after call)"]
        DRAG["DPI-Safe Drag &amp; Resize"]
        SC["Customizable Global Shortcuts"]
    end

    subgraph Miniplayer["Miniplayer Window (renderer.js)"]
        PC2["Receiver RTCPeerConnection\n(jitterBufferTarget=0 · playoutDelayHint=0)"]
        STAGE["&lt;video&gt; Stage + Switcher + Corner Resize"]
        UI["Controls · Settings Dropdown · Shortcuts"]
        PC2 --> STAGE
    end

    PC1 <-->|One-time local SDP/ICE| PC2
    DOM -->|State diff| Main
    Main --> UI
```

---

## Update & Uninstall

### Update (Setelah Discord Auto-Update)

Setiap kali Discord Desktop memperbarui versi (`app-1.0.xxxx`), jalankan ulang perintah instalasi di PowerShell atau `npm run inject`, lalu restart penuh Discord:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

### Uninstall

Menghapus ekstensi sepenuhnya sekaligus memulihkan file `index.js` asli Discord dari backup otomatis:

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
```

Atau dari folder lokal:

```powershell
npm run uninject
```

---

## FAQ & Troubleshooting

<details>
<summary><b>Miniplayer belum muncul setelah install?</b></summary>

Pastikan Anda sudah melakukan **Quit penuh** (klik kanan ikon Discord di System Tray -> *Quit Discord*, bukan sekadar menutup tombol `X`), lalu buka Discord kembali. Cek status injeksi dengan:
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

---

## Kontribusi

Kontribusi, laporan bug, dan saran fitur sangat disambut! Baca panduan singkat di [CONTRIBUTING.md](CONTRIBUTING.md) atau buka [Issues](https://github.com/amrudzr/discord-call-miniplayer/issues).

## Lisensi

Dirilis di bawah lisensi [MIT](LICENSE).
