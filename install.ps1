# Discord Call Miniplayer - One-Liner Installer and Updater (Windows)
# Usage (install or update):
#   irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
#
# Optional overrides via environment variables:
#   $env:DMP_REPO = "owner/repo"; $env:DMP_BRANCH = "main"; irm ... | iex

& {
  $ErrorActionPreference = "Stop"

  $Repo = if ($env:DMP_REPO) { $env:DMP_REPO.Trim() } else { "amrudzr/discord-call-miniplayer" }
  $Branch = if ($env:DMP_BRANCH) { $env:DMP_BRANCH.Trim() } else { "main" }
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

  # Validate repository/branch/path inputs against injection or accidental deletion
  if ($Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
    Write-Err "Format DMP_REPO tidak valid: '$Repo'. Gunakan format 'owner/repo'."
    return
  }
  if (($Branch -notmatch '^[A-Za-z0-9_./-]+$') -or ($Branch -match '\.\.')) {
    Write-Err "Format DMP_BRANCH tidak valid: '$Branch'."
    return
  }
  if (-not (Test-SafeInstallDir $InstallDir)) {
    Write-Err "DMP_INSTALL_DIR tidak aman untuk digunakan: '$InstallDir'."
    return
  }

  Write-Host ""
  Write-Host "=== Discord Call Miniplayer Installer / Updater ===" -ForegroundColor Magenta
  Write-Host "Repository : https://github.com/$Repo ($Branch)"
  Write-Host "Target Dir : $InstallDir"
  Write-Host ""

  # 1. Verify Node.js >= 18
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-Err "Node.js tidak ditemukan. Install terlebih dahulu dengan:"
    Write-Host "  winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    Write-Host "Lalu tutup & buka kembali terminal, kemudian jalankan ulang installer ini."
    return
  }

  $nodeVerRaw = (& node -v).Trim().TrimStart('v')
  $nodeMajor = [int]($nodeVerRaw.Split('.')[0])
  if ($nodeMajor -lt 18) {
    Write-Err "Node.js versi $nodeVerRaw terdeteksi. Diperlukan Node.js >= 18."
    return
  }
  Write-Ok "Node.js v$nodeVerRaw terdeteksi."

  # 2. Verify Discord Desktop exists locally
  $discordChannels = @("Discord", "DiscordPTB", "DiscordCanary")
  $foundDiscord = $false
  foreach ($ch in $discordChannels) {
    if (Test-Path (Join-Path $env:LOCALAPPDATA $ch)) {
      $foundDiscord = $true
      break
    }
  }
  if (-not $foundDiscord) {
    Write-Warn "Folder instalasi Discord Desktop tidak ditemukan di $env:LOCALAPPDATA."
    Write-Warn "Pastikan Discord Desktop sudah terpasang (bukan versi Web/Microsoft Store)."
    return
  }

  # 3. Download or update repository into $InstallDir
  $gitCmd = Get-Command git -ErrorAction SilentlyContinue
  $repoUrl = "https://github.com/$Repo.git"
  $zipUrl = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"

  if ($gitCmd -and (Test-Path (Join-Path $InstallDir ".git"))) {
    Write-Info "Instalasi lama terdeteksi. Memperbarui via git pull..."
    Push-Location $InstallDir
    try {
      & git pull --ff-only origin $Branch
      if ($LASTEXITCODE -ne 0) {
        throw "git pull gagal (exit code $LASTEXITCODE)."
      }
    } finally {
      Pop-Location
    }
    Write-Ok "Repository berhasil diperbarui."
  } elseif ($gitCmd) {
    if (Test-Path $InstallDir) {
      Write-Info "Membersihkan folder lama $InstallDir..."
      Remove-Item -Path $InstallDir -Recurse -Force
    }
    Write-Info "Meng-clone repository via git..."
    & git clone --depth 1 --branch $Branch $repoUrl $InstallDir
    if ($LASTEXITCODE -ne 0) {
      throw "git clone gagal (exit code $LASTEXITCODE)."
    }
    Write-Ok "Repository berhasil di-clone."
  } else {
    Write-Info "Git tidak tersedia - mengunduh arsip ZIP dari GitHub..."
    $tmpZip = Join-Path $env:TEMP ("discord-call-miniplayer-" + [Guid]::NewGuid().ToString("N") + ".zip")
    $tmpExtract = Join-Path $env:TEMP ("discord-call-miniplayer-" + [Guid]::NewGuid().ToString("N"))

    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
      Expand-Archive -Path $tmpZip -DestinationPath $tmpExtract -Force

      $extractedRoot = Get-ChildItem -Path $tmpExtract -Directory | Select-Object -First 1
      if (-not $extractedRoot) {
        throw "Isi arsip ZIP kosong atau tidak valid."
      }

      if (Test-Path $InstallDir) {
        Remove-Item -Path $InstallDir -Recurse -Force
      }
      New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
      Copy-Item -Path (Join-Path $extractedRoot.FullName "*") -Destination $InstallDir -Recurse -Force
      Write-Ok "Repository berhasil diunduh dan diekstrak."
    } finally {
      if (Test-Path $tmpZip) { Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue }
      if (Test-Path $tmpExtract) { Remove-Item -Path $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }

  # 4. Inject into Discord Desktop & attempt live Hot-Reload
  Write-Info "Menyuntikkan Discord Call Miniplayer ke Discord Desktop..."
  $hotReloaded = $false
  Push-Location $InstallDir
  try {
    & node "scripts/injector.js" inject
    if ($LASTEXITCODE -ne 0) {
      throw "Injeksi gagal (exit code $LASTEXITCODE)."
    }
    Write-Host ""
    & node "scripts/injector.js" status
    if (Test-Path "scripts/reload.js") {
      Write-Host ""
      & node "scripts/reload.js" --update
      if ($LASTEXITCODE -eq 0) {
        $hotReloaded = $true
      }
    }
  } finally {
    Pop-Location
  }

  Write-Host ""
  if ($hotReloaded) {
    Write-Ok "Update selesai dan langsung diterapkan lewat Hot-Reload (tanpa restart Discord)!"
  } else {
    Write-Ok "Instalasi selesai!"
    Write-Host "Langkah terakhir: Quit penuh Discord dari System Tray (pojok kanan bawah), lalu buka kembali." -ForegroundColor Yellow
    Write-Host "(Mulai v2.4.0 ke atas, update berikutnya otomatis aktif via Hot-Reload tanpa restart Discord.)" -ForegroundColor Gray
  }
  Write-Host "Untuk menghapus ekstensi kapan saja, jalankan:" -ForegroundColor Gray
  Write-Host "  irm https://raw.githubusercontent.com/$Repo/$Branch/uninstall.ps1 | iex" -ForegroundColor Gray
  Write-Host ""
}
