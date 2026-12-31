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
    Write-Err "Invalid DMP_REPO format: '$Repo'. Expected 'owner/repo'."
    return
  }
  if (($Branch -notmatch '^[A-Za-z0-9_./-]+$') -or ($Branch -match '\.\.')) {
    Write-Err "Invalid DMP_BRANCH format: '$Branch'."
    return
  }
  if (-not (Test-SafeInstallDir $InstallDir)) {
    Write-Err "Unsafe DMP_INSTALL_DIR path: '$InstallDir'."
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
    Write-Err "Node.js not found. Please install Node.js LTS first:"
    Write-Host "  winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    Write-Host "Then reopen your terminal and re-run this installer."
    return
  }

  $nodeVerRaw = (& node -v).Trim().TrimStart('v')
  $nodeMajor = [int]($nodeVerRaw.Split('.')[0])
  if ($nodeMajor -lt 18) {
    Write-Err "Detected Node.js v$nodeVerRaw. Node.js >= 18 is required."
    return
  }
  Write-Ok "Detected Node.js v$nodeVerRaw."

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
    Write-Warn "Discord Desktop installation folder not found in $env:LOCALAPPDATA."
    Write-Warn "Make sure Discord Desktop is installed (not Web or Microsoft Store)."
    return
  }

  # 3. Download or update repository into $InstallDir
  $gitCmd = Get-Command git -ErrorAction SilentlyContinue
  $repoUrl = "https://github.com/$Repo.git"
  $zipUrl = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"

  if ($gitCmd -and (Test-Path (Join-Path $InstallDir ".git"))) {
    Write-Info "Existing installation detected. Updating via git pull..."
    Push-Location $InstallDir
    try {
      & git pull --ff-only origin $Branch
      if ($LASTEXITCODE -ne 0) {
        throw "git pull failed (exit code $LASTEXITCODE)."
      }
    } finally {
      Pop-Location
    }
    Write-Ok "Repository updated."
  } elseif ($gitCmd) {
    if (Test-Path $InstallDir) {
      Write-Info "Cleaning previous folder $InstallDir..."
      Remove-Item -Path $InstallDir -Recurse -Force
    }
    Write-Info "Cloning repository via git..."
    & git clone --depth 1 --branch $Branch $repoUrl $InstallDir
    if ($LASTEXITCODE -ne 0) {
      throw "git clone failed (exit code $LASTEXITCODE)."
    }
    Write-Ok "Repository cloned."
  } else {
    Write-Info "Git not available - downloading ZIP archive from GitHub..."
    $tmpZip = Join-Path $env:TEMP ("discord-call-miniplayer-" + [Guid]::NewGuid().ToString("N") + ".zip")
    $tmpExtract = Join-Path $env:TEMP ("discord-call-miniplayer-" + [Guid]::NewGuid().ToString("N"))

    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
      Expand-Archive -Path $tmpZip -DestinationPath $tmpExtract -Force

      $extractedRoot = Get-ChildItem -Path $tmpExtract -Directory | Select-Object -First 1
      if (-not $extractedRoot) {
        throw "Downloaded ZIP archive is empty or invalid."
      }

      if (Test-Path $InstallDir) {
        Remove-Item -Path $InstallDir -Recurse -Force
      }
      New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
      Copy-Item -Path (Join-Path $extractedRoot.FullName "*") -Destination $InstallDir -Recurse -Force
      Write-Ok "Repository downloaded and extracted."
    } finally {
      if (Test-Path $tmpZip) { Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue }
      if (Test-Path $tmpExtract) { Remove-Item -Path $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }

  # 4. Inject into Discord Desktop & attempt live Hot-Reload
  Write-Info "Injecting Discord Call Miniplayer into Discord Desktop..."
  $hotReloaded = $false
  Push-Location $InstallDir
  try {
    & node "scripts/injector.js" inject
    if ($LASTEXITCODE -ne 0) {
      throw "Injection failed (exit code $LASTEXITCODE)."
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
    Write-Ok "Update complete and applied live via Hot-Reload (no Discord restart needed)!"
  } else {
    Write-Ok "Installation complete!"
    Write-Host "Final step: Fully quit Discord from the System Tray (bottom-right corner), then reopen it." -ForegroundColor Yellow
    Write-Host "(On v2.4.0+, future updates apply live via Hot-Reload without restarting Discord.)" -ForegroundColor Gray
  }
  Write-Host "To uninstall anytime, run:" -ForegroundColor Gray
  Write-Host "  irm https://raw.githubusercontent.com/$Repo/$Branch/uninstall.ps1 | iex" -ForegroundColor Gray
  Write-Host ""
}
