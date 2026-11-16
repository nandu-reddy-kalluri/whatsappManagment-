<#
.SYNOPSIS
  Safely stops the WACRM Typebot containers without removing persistent data volumes.
#>

$composeFile = Join-Path $PSScriptRoot "..\docker-compose.typebot.yml"

Write-Host "Stopping Typebot containers..." -ForegroundColor Yellow
docker compose -f $composeFile stop
Write-Host "Typebot containers stopped. Persistent database and redis volumes preserved." -ForegroundColor Green
