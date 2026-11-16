<#
.SYNOPSIS
  Checks status and health of the WACRM Typebot stack.
#>

$composeFile = Join-Path $PSScriptRoot "..\docker-compose.typebot.yml"

Write-Host "--- Container Status ---" -ForegroundColor Cyan
docker compose -f $composeFile ps

Write-Host "`n--- Health Endpoints ---" -ForegroundColor Cyan

# Builder
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $builder = Invoke-RestMethod -Uri "http://localhost:8080/api/orpc/healthz" -Method Post -Body "{}" -ContentType "application/json" -TimeoutSec 3 -ErrorAction Stop
    $sw.Stop()
    Write-Host "Builder (http://localhost:8080): ONLINE ($($sw.ElapsedMilliseconds)ms) - $($builder | ConvertTo-Json -Compress)" -ForegroundColor Green
} catch {
    Write-Host "Builder (http://localhost:8080): OFFLINE / UNREACHABLE ($($_.Exception.Message))" -ForegroundColor Red
}

# Viewer
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $viewer = Invoke-RestMethod -Uri "http://localhost:8081/api/healthz" -Method Get -TimeoutSec 3 -ErrorAction Stop
    $sw.Stop()
    Write-Host "Viewer  (http://localhost:8081): ONLINE ($($sw.ElapsedMilliseconds)ms) - $($viewer | ConvertTo-Json -Compress)" -ForegroundColor Green
} catch {
    Write-Host "Viewer  (http://localhost:8081): OFFLINE / UNREACHABLE ($($_.Exception.Message))" -ForegroundColor Red
}
