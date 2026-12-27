# Discord Call Miniplayer - One-Liner Installer (Windows)
# Usage:
#   irm https://raw.githubusercontent.com/amrudzr/discord-call-miniplayer/main/install.ps1 | iex
#
# Optional overrides via environment variables:
#   $env:DMP_REPO = "owner/repo"; $env:DMP_BRANCH = "main"; irm ... | iex

& {
  $ErrorActionPreference = "Stop"

  $Repo = if ($env:DMP_REPO) { $env:DMP_REPO } else { "amrudzr/discord-call-miniplayer" }
  $Branch = if ($env:DMP_BRANCH) { $env:DMP_BRANCH } else { "main" }
  $InstallDir = if ($env:DMP_INSTALL_DIR) { $env:DMP_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "discord-call-miniplayer" }

  function Write-Info([string]$msg) { Write-Host "[INFO] $msg" -ForegroundColor Cyan }
  function Write-Ok([string]$msg) { Write-Host "[OK]   $msg" -ForegroundColor Green }
  function Write-Warn([string]$msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }
  function Write-Err([string]$msg) { Write-Host "[ERR]  $msg" -ForegroundColor Red }

  Write-Host ""
  Write-Host "=== Discord Call Miniplayer Installer ===" -ForegroundColor Magenta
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

  # 4. Inject into Discord Desktop
  Write-Info "Menyuntikkan Discord Call Miniplayer ke Discord Desktop..."
  Push-Location $InstallDir
  try {
    & node "scripts/injector.js" inject
    if ($LASTEXITCODE -ne 0) {
      throw "Injeksi gagal (exit code $LASTEXITCODE)."
    }
    Write-Host ""
    & node "scripts/injector.js" status
  } finally {
    Pop-Location
  }

  Write-Host ""
  Write-Ok "Instalasi selesai!"
  Write-Host "Langkah terakhir: Quit penuh Discord dari System Tray (pojok kanan bawah), lalu buka kembali." -ForegroundColor Yellow
  Write-Host "Untuk menghapus ekstensi kapan saja, jalankan:" -ForegroundColor Gray
  Write-Host "  irm https://raw.githubusercontent.com/$Repo/$Branch/uninstall.ps1 | iex" -ForegroundColor Gray
  Write-Host ""
}
