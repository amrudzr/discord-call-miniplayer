# Discord Call Miniplayer v2.3.0

Rilis **v2.3.0** memperbaiki bug pembesaran window saat drag, memperbaiki sinkronisasi real-time video lawan, serta menambahkan **drag handle titik tiga horizontal di tengah atas** dan **corner resize handle**.

## Quick Install

Jalankan perintah berikut di **PowerShell** (Windows 10/11, Node.js >= 18):

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Lalu **Quit penuh Discord dari System Tray** dan buka kembali.

## Highlights

- **Fix Bug Hold Drag (DPI-Safe)** — Menahan tombol drag kini 100% stabil dan tidak lagi membuat window membesar di layar Windows dengan DPI scaling.
- **Real-Time Video Sync** — `backgroundThrottling: false` saat call aktif, `liveTrack` langsung, `jitterBufferTarget = 0`, `playoutDelayHint = 0`, serta `b=AS:15000` agar video lawan bergerak sinkron real-time dengan Discord.
- **Top-Center Horizontal Drag Bar (`⋯`)** — Tiga titik horizontal berada di tengah atas miniplayer dengan kursor tangan (`grab` / `grabbing`).
- **Resizable Miniplayer (`⌟`)** — Tarik pojok kanan bawah untuk memperlebar atau memperkecil ukuran miniplayer & video (klik 2x untuk reset).
- **Compact Video Mode** — Video lawan tetap tampil saat mode Compact aktif dalam kartu mini (`264×222`).
- **UI Bersih & Kontrol Lengkap** — Ping lawan di pojok kiri atas video, ping Anda di header (hover untuk `... ms`), dropdown pengaturan (`Opacity`, `Self On/Off`, `All Desk`), ikon dicoret, Share Screen, Camera, serta 9 Custom Global Shortcuts.
- **Windows Virtual Desktop Support** — Otomatis ikut berpindah saat Anda mengganti Virtual Desktop (`Win + Ctrl + Left/Right`).
- **Easy Uninstall** — Pulihkan Discord ke kondisi semula kapan saja dengan:
  ```powershell
  irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex
  ```

## Verification Checklist

- [x] Unit tests (`npm test`: config, resize bounds, shortcuts, injector) lulus
- [x] Sintaks JavaScript & PowerShell AST terverifikasi
- [x] Ukuran window stabil saat menahan drag handle
- [x] Video lawan sinkron real-time saat normal maupun compact mode
- [x] Backup otomatis `index.js.bak` terjaga & uninstall bersih
