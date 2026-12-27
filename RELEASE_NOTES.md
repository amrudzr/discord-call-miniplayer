# Discord Call Miniplayer v2.3.1

Rilis perbaikan **v2.3.1** memperbaiki `ParserError` pada Windows PowerShell 5.1 saat menjalankan installer satu baris via `irm ... | iex`, serta menambahkan pengecekan regresi otomatis di CI.

## Quick Install

Jalankan perintah berikut di **PowerShell** (Windows 10/11, Node.js >= 18):

```powershell
irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
```

Lalu **Quit penuh Discord dari System Tray** dan buka kembali.

## What's Fixed in v2.3.1

- **Windows PowerShell 5.1 `irm ... | iex` Fix** — Menghapus blok `param(...)` dengan sub-ekspresi `$(if ...)` dari `install.ps1` dan `uninstall.ps1` serta membungkus seluruh eksekusi di dalam scriptblock `& { ... }` agar 100% kompatibel dengan `Invoke-Expression` di Windows PowerShell 5.1 tanpa membocorkan variabel maupun `$ErrorActionPreference` ke terminal pengguna.
- **CI Regression Check** — Menambahkan uji parsing `iex` di `windows-latest` (`powershell` 5.1) pada `.github/workflows/ci.yml`.
