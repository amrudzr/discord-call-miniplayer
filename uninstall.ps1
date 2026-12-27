# Discord Call Miniplayer - One-Liner Uninstaller (Windows)
# Usage:
#   irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex

& {
  $ErrorActionPreference = "Stop"

  $InstallDir = if ($env:DMP_INSTALL_DIR) { $env:DMP_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "discord-call-miniplayer" }

  function Write-Info([string]$msg) { Write-Host "[INFO] $msg" -ForegroundColor Cyan }
  function Write-Ok([string]$msg) { Write-Host "[OK]   $msg" -ForegroundColor Green }
  function Write-Warn([string]$msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }

  Write-Host ""
  Write-Host "=== Discord Call Miniplayer Uninstaller ===" -ForegroundColor Magenta
  Write-Host ""

  $injectorPath = Join-Path $InstallDir "scripts\injector.js"
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue

  if ((Test-Path $injectorPath) -and $nodeCmd) {
    Write-Info "Mengembalikan file Discord asli (uninject)..."
    Push-Location $InstallDir
    try {
      & node "scripts/injector.js" uninject
    } finally {
      Pop-Location
    }
  } else {
    # Fallback cleanup: restore from .bak or strip marker block directly
    Write-Warn "Injector lokal tidak ditemukan - menjalankan pemulihan fallback..."
    $channels = @("Discord", "DiscordPTB", "DiscordCanary")
    $markerStart = "// >>> discord-call-miniplayer:start"
    $markerEnd = "// <<< discord-call-miniplayer:end"

    foreach ($ch in $channels) {
      $pattern = Join-Path $env:LOCALAPPDATA "$ch\app-*\modules\discord_desktop_core-*\discord_desktop_core\index.js"
      $files = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue
      foreach ($f in $files) {
        $bak = "$($f.FullName).bak"
        if (Test-Path $bak) {
          Copy-Item -Path $bak -Destination $f.FullName -Force
          Remove-Item -Path $bak -Force
          Write-Ok "Dipulihkan dari backup: $($f.FullName)"
        } else {
          $content = Get-Content -Path $f.FullName -Raw
          $s = $content.IndexOf($markerStart)
          $e = $content.IndexOf($markerEnd)
          if ($s -ge 0 -and $e -gt $s) {
            $after = $content.Substring($e + $markerEnd.Length) -replace "^\r?\n", ""
            $restored = $content.Substring(0, $s) + $after
            if ([string]::IsNullOrWhiteSpace($restored)) {
              $restored = "module.exports = require('./core.asar');`n"
            }
            Set-Content -Path $f.FullName -Value $restored -NoNewline
            Write-Ok "Hook dihapus: $($f.FullName)"
          }
        }
      }
    }
  }

  if (Test-Path $InstallDir) {
    Write-Info "Menghapus folder $InstallDir..."
    Remove-Item -Path $InstallDir -Recurse -Force
    Write-Ok "Folder instalasi telah dihapus."
  } else {
    Write-Info "Folder instalasi $InstallDir tidak ditemukan (sudah bersih)."
  }

  Write-Host ""
  Write-Ok "Uninstall selesai! Quit penuh Discord dari System Tray lalu buka kembali untuk menerapkan."
  Write-Host ""
}
