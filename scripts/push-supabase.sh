#!/usr/bin/env bash
set -euo pipefail

echo "=========================================================="
echo "  WACRM Supabase Database Migration Deployment Tool       "
echo "=========================================================="

# 1. Regenerate consolidated full schema
echo -e "\n[1/3] Refreshing consolidated schema (supabase/FULL_SCHEMA_PRODUCTION.sql)..."
npx tsx scripts/generate-full-schema.ts

# 2. Check for password
if [ -z "${SUPABASE_DB_PASSWORD:-}" ]; then
    echo -e "\n[!] SUPABASE_DB_PASSWORD is not set in environment."
    read -rsp "Enter Supabase database password (or press Enter to view dashboard SQL option): " SUPABASE_DB_PASSWORD
    echo ""
fi

if [ -z "${SUPABASE_DB_PASSWORD:-}" ]; then
    echo -e "\n----------------------------------------------------------"
    echo "No password provided. You can run migrations directly via Supabase Web Dashboard:"
    echo "  1. Open: https://supabase.com/dashboard/project/heouczbjscsesubgezev/sql"
    echo "  2. Open the file 'supabase/FULL_SCHEMA_PRODUCTION.sql' in this project."
    echo "  3. Copy the entire file contents and paste into the Supabase SQL Editor."
    echo "  4. Click 'Run' to apply all 69 migrations in one single execution."
    echo "----------------------------------------------------------"
    exit 0
fi

export SUPABASE_DB_PASSWORD
ENCODED_PASS=$(node -e "console.log(encodeURIComponent(process.env.SUPABASE_DB_PASSWORD))")
POOLER_URL="postgresql://postgres.heouczbjscsesubgezev:${ENCODED_PASS}@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres"

echo -e "\n[2/3] Pushing all 69 migrations to remote Supabase..."
npx supabase db push --yes --remote "$POOLER_URL"
echo -e "\n[3/3] Migration push completed successfully!"

