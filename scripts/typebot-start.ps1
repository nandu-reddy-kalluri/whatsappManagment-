<#
.SYNOPSIS
  Starts the WACRM Typebot stack using pinned upstream images v3.19.1.
.DESCRIPTION
  Orchestrates the PostgreSQL 16 database, Redis Alpine cache, Typebot Builder,
  and Typebot Viewer containers. Waits for healthchecks to pass before reporting ready.
#>

$ErrorActionPreference = "Stop"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  WACRM Typebot.io Orchestration Stack" -ForegroundColor Cyan
Write-Host "  Pinned Upstream Version: v3.19.1" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# 1. Verify Docker CLI
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    Write-Error "Docker is not installed or not in PATH. Please install Docker Desktop."
    exit 1
}

# 2. Check if Docker daemon is running
Write-Host "Checking Docker daemon status..." -ForegroundColor Gray
$dockerRunning = $false
try {
    $null = docker info 2>&1
    if ($LASTEXITCODE -eq 0) {
        $dockerRunning = $true
    }
} catch {
    $dockerRunning = $false
}

if (-not $dockerRunning) {
    Write-Host "Docker daemon is not running." -ForegroundColor Yellow
    $dockerDesktopPath = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    if (Test-Path $dockerDesktopPath) {
        Write-Host "Starting Docker Desktop from $dockerDesktopPath..." -ForegroundColor Yellow
        Start-Process -FilePath $dockerDesktopPath
        Write-Host "Waiting up to 60 seconds for Docker daemon to become responsive..." -ForegroundColor Gray
        $timeout = 60
        $elapsed = 0
        while ($elapsed -lt $timeout) {
            Start-Sleep -Seconds 3
            $elapsed += 3
            try {
                $null = docker info 2>&1
                if ($LASTEXITCODE -eq 0) {
                    $dockerRunning = $true
                    break
                }
            } catch {}
            Write-Host -NoNewline "."
        }
        Write-Host ""
    }
    
    if (-not $dockerRunning) {
        Write-Warning "Docker Desktop is still initializing or could not be reached."
        Write-Warning "Please launch Docker Desktop and run this script again."
        exit 1
    }
}

Write-Host "Docker daemon is ready." -ForegroundColor Green

# 3. Verify .env.typebot file
$composeFile = Join-Path $PSScriptRoot "..\docker-compose.typebot.yml"
$envFile = Join-Path $PSScriptRoot "..\.env.typebot"
$envExample = Join-Path $PSScriptRoot "..\.env.typebot.example"

if (-not (Test-Path $envFile)) {
    if (Test-Path $envExample) {
        Write-Host "Creating .env.typebot from .env.typebot.example..." -ForegroundColor Yellow
        Copy-Item -Path $envExample -Destination $envFile
    } else {
        Write-Error ".env.typebot and .env.typebot.example not found."
        exit 1
    }
}

# 4. Boot docker-compose stack
Write-Host "Starting Typebot containers (Builder, Viewer, DB, Redis)..." -ForegroundColor Cyan
docker compose -f $composeFile up -d

if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to start docker-compose stack."
    exit $LASTEXITCODE
}

# 5. Healthcheck wait loop
Write-Host "Waiting for Typebot services to become healthy..." -ForegroundColor Gray
$builderUrl = "http://localhost:8080/api/orpc/healthz"
$viewerUrl = "http://localhost:8081/api/healthz"
$maxWait = 60
$waitCount = 0
$builderHealthy = $false
$viewerHealthy = $false

while ($waitCount -lt $maxWait) {
    Start-Sleep -Seconds 2
    $waitCount += 2

    if (-not $builderHealthy) {
        try {
            $resp = Invoke-RestMethod -Uri $builderUrl -Method Post -Body "{}" -ContentType "application/json" -TimeoutSec 2 -ErrorAction SilentlyContinue
            if ($resp.json.status -eq "ok" -or $resp.status -eq "ok" -or $resp.ok) {
                $builderHealthy = $true
            }
        } catch {}
    }

    if (-not $viewerHealthy) {
        try {
            $resp = Invoke-RestMethod -Uri $viewerUrl -Method Get -TimeoutSec 2 -ErrorAction SilentlyContinue
            if ($resp.status -eq "ok" -or $resp.ok -or $LASTEXITCODE -eq 0) {
                $viewerHealthy = $true
            }
        } catch {}
    }

    if ($builderHealthy -and $viewerHealthy) {
        break
    }
    Write-Host -NoNewline "."
}
Write-Host ""

if ($builderHealthy -and $viewerHealthy) {
    Write-Host "========================================" -ForegroundColor Green
    Write-Host " Typebot stack is online and healthy!" -ForegroundColor Green
    Write-Host "========================================" -ForegroundColor Green
    Write-Host " Builder URL:     http://localhost:8080" -ForegroundColor White
    Write-Host " Viewer URL:      http://localhost:8081" -ForegroundColor White
    Write-Host " WACRM Embedded:  http://localhost:3000/flows" -ForegroundColor White
    Write-Host " PostgreSQL:      localhost:5433 (db: typebot)" -ForegroundColor White
    Write-Host " Redis:           localhost:6380" -ForegroundColor White
} else {
    Write-Host "Stack started, but health checks are still initializing." -ForegroundColor Yellow
    Write-Host "Check status anytime with: pwsh scripts/typebot-status.ps1" -ForegroundColor Gray
}
