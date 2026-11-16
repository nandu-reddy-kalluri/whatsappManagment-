<#
.SYNOPSIS
    Deploys WACRM database migrations to the Supabase remote project.
.DESCRIPTION
    Pushes all 69 migrations to the remote Supabase project linked to WACRM (heouczbjscsesubgezev).
    If SUPABASE_DB_PASSWORD is not set in the environment, prompts securely for it.
.EXAMPLE
    .\scripts\push-supabase.ps1
.EXAMPLE
    $env:SUPABASE_DB_PASSWORD="your-db-password"; .\scripts\push-supabase.ps1
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Password,

    [Parameter(Mandatory = $false)]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  WACRM Supabase Database Migration Deployment Tool       " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Regenerate consolidated full schema first
Write-Host "`n[1/3] Refreshing consolidated schema (supabase/FULL_SCHEMA_PRODUCTION.sql)..." -ForegroundColor Yellow
npx tsx scripts/generate-full-schema.ts

# 2. Check for password
$dbPassword = $Password
if (-not $dbPassword) {
    $dbPassword = $env:SUPABASE_DB_PASSWORD
}

if (-not $dbPassword) {
    Write-Host "`n[!] SUPABASE_DB_PASSWORD is not set in environment." -ForegroundColor Yellow
    $securePass = Read-Host -Prompt "Enter Supabase database password (or press Enter to view dashboard SQL option)" -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
    $dbPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

if (-not $dbPassword) {
    Write-Host "`n----------------------------------------------------------" -ForegroundColor Green
    Write-Host "No password provided. You can run migrations directly via Supabase Web Dashboard:" -ForegroundColor Green
    Write-Host "  1. Open: https://supabase.com/dashboard/project/heouczbjscsesubgezev/sql" -ForegroundColor White
    Write-Host "  2. Open the file 'supabase/FULL_SCHEMA_PRODUCTION.sql' in this project." -ForegroundColor White
    Write-Host "  3. Copy the entire file contents and paste into the Supabase SQL Editor." -ForegroundColor White
    Write-Host "  4. Click 'Run' to apply all 69 migrations in one single execution." -ForegroundColor White
    Write-Host "----------------------------------------------------------" -ForegroundColor Green
    exit 0
}

# 3. Execute remote db push
$encodedPass = [System.Uri]::EscapeDataString($dbPassword)
$poolerUrl = "postgresql://postgres.heouczbjscsesubgezev:$encodedPass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres"

$pushArgs = @("supabase", "db", "push", "--yes", "--include-all", "--remote", $poolerUrl)
if ($DryRun) {
    $pushArgs += "--dry-run"
    Write-Host "`n[2/3] Performing dry-run remote migration comparison..." -ForegroundColor Yellow
} else {
    Write-Host "`n[2/3] Pushing all 69 migrations to remote Supabase..." -ForegroundColor Yellow
}

try {
    npx @pushArgs
    Write-Host "`n[3/3] Migration push completed successfully!" -ForegroundColor Green
} catch {
    Write-Host "`n[!] CLI migration push encountered an error: $_" -ForegroundColor Red
    Write-Host "Alternative: Paste 'supabase/FULL_SCHEMA_PRODUCTION.sql' directly into the Supabase Dashboard SQL Editor." -ForegroundColor Yellow
    exit 1
}

