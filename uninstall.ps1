# Discord Call Miniplayer - One-Liner Uninstaller (Windows)
# Usage:
#   irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/uninstall.ps1 | iex

& {
  $ErrorActionPreference = "Stop"

  $InstallDir = if ($env:DMP_INSTALL_DIR) { $env:DMP_INSTALL_DIR.Trim() } else { Join-Path $env:LOCALAPPDATA "discord-call-miniplayer" }

  function Write-Info([string]$msg) { Write-Host "[INFO] $msg" -ForegroundColor Cyan }
  function Write-Ok([string]$msg) { Write-Host "[OK]   $msg" -ForegroundColor Green }
  function Write-Warn([string]$msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }
  function Write-Err([string]$msg) { Write-Host "[ERR]  $msg" -ForegroundColor Red }

  function Test-SafeInstallDir([string]$targetDir) {
    if ([string]::IsNullOrWhiteSpace($targetDir)) { return $false }
    if (-not [System.IO.Path]::IsPathRooted($targetDir)) { return $false }
    $full = [System.IO.Path]::GetFullPath($targetDir).TrimEnd('\', '/')
    $segments = $full -split '[\\/]'
    if ($segments.Length -lt 3) { return $false }

    $blocked = @(
      $env:SystemRoot,
      $env:ProgramFiles,
      ${env:ProgramFiles(x86)},
      $env:USERPROFILE,
      $env:LOCALAPPDATA,
      $env:APPDATA,
      $env:TEMP
    )
    foreach ($b in $blocked) {
      if (-not [string]::IsNullOrWhiteSpace($b)) {
        $bf = [System.IO.Path]::GetFullPath($b).TrimEnd('\', '/')
        if ($full.Equals($bf, [System.StringComparison]::OrdinalIgnoreCase)) {
          return $false
        }
      }
    }
    return $true
  }

  if (-not (Test-SafeInstallDir $InstallDir)) {
    Write-Err "Unsafe DMP_INSTALL_DIR path: '$InstallDir'."
    return
  }

  Write-Host ""
  Write-Host "=== Discord Call Miniplayer Uninstaller ===" -ForegroundColor Magenta
  Write-Host ""

  $injectorPath = Join-Path $InstallDir "scripts\injector.js"
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue

  if ((Test-Path $injectorPath) -and $nodeCmd) {
    Write-Info "Restoring original Discord files (uninject)..."
    Push-Location $InstallDir
    try {
      & node "scripts/injector.js" uninject
    } finally {
      Pop-Location
    }
  } else {
    # Fallback cleanup: restore from .bak or strip marker block directly
    Write-Warn "Local injector not found - running fallback restoration..."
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
          Write-Ok "Restored from backup: $($f.FullName)"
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
            Write-Ok "Hook removed: $($f.FullName)"
          }
        }
      }
    }
  }

  if (Test-Path $InstallDir) {
    Write-Info "Removing folder $InstallDir..."
    Remove-Item -Path $InstallDir -Recurse -Force
    Write-Ok "Installation folder removed."
  } else {
    Write-Info "Installation folder $InstallDir not found (already clean)."
  }

  Write-Host ""
  Write-Ok "Uninstall complete! Fully quit Discord from the System Tray and reopen it to finish."
  Write-Host ""
}
