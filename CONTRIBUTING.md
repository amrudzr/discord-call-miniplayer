# Contributing to Discord Call Miniplayer

Terima kasih telah tertarik untuk berkontribusi! Berikut panduan singkat untuk memulai pengembangan secara lokal.

## Setup Lokal

1. Pastikan **Windows 10/11**, **Node.js ≥ 18**, dan **Discord Desktop** sudah terpasang.
2. Fork dan clone repository ini:
   ```powershell
   git clone https://github.com/amrudzr/discord-call-miniplayer.git
   cd discord-call-miniplayer
   ```
3. Pasang ekstensi dari folder pengembangan Anda ke Discord lokal:
   ```powershell
   npm run inject
   npm run status
   ```
4. Restart penuh Discord dari System Tray untuk menguji perubahan Anda.

## Struktur Proyek

```text
discord-call-miniplayer/
├── install.ps1                  # One-liner installer (git clone / ZIP fallback)
├── uninstall.ps1                # One-liner uninstaller & backup restoration
├── scripts/
│   ├── injector.js              # CLI inject / uninject / status ke discord_desktop_core
│   └── pin-window.ps1           # Helper COM Win32 (IVirtualDesktopPinnedApps)
├── src/
│   ├── main/
│   │   ├── config.js            # Manajemen & sanitasi config.json
│   │   ├── index.js             # Entry point Main Process, IPC & global shortcuts
│   │   ├── miniplayer-window.js # Lifecycle BrowserWindow, drag DPI-safe & resize
│   │   └── win-desktop-pin.js   # Bridge ke pin-window.ps1
│   ├── miniplayer/
│   │   ├── preload.js           # contextBridge IPC aman
│   │   ├── index.html           # Markup UI miniplayer
│   │   ├── styles.css           # Styling dark glassmorphism & layout mode
│   │   └── renderer.js          # WebRTC receiver, pointer drag/resize & UI state
│   └── renderer/
│       └── discord-bridge.js    # Observer UI Discord, ping & WebRTC video sender
└── tests/
    ├── config.test.js
    └── injector.test.js
```

## Menjalankan Pengujian

Sebelum mengirim Pull Request, pastikan seluruh pemeriksaan berikut lulus tanpa error:

```powershell
npm test
Get-ChildItem -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
```

## Pedoman Pull Request

- Pertahankan prinsip **zero external runtime dependencies** agar instalasi tetap ringan dan cepat.
- Jaga agar tidak ada polling atau timer berat saat call tidak aktif (*lazy lifecycle*).
- Tambahkan unit test pada `tests/` untuk setiap logika konfigurasi atau injector baru.
