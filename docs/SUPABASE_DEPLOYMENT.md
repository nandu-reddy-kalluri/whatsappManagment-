# WACRM — Supabase Database Production Deployment Guide

This guide details how to deploy the complete WACRM schema and all 69 migrations to your Supabase PostgreSQL database.

---

## Architecture & Schema Overview

WACRM uses Supabase as its primary database and authentication provider. The database schema encompasses all 14 project phases (Phases 0 through 13):

- **Multi-Tenant Foundation**: Accounts, profiles, account members, invitations, presence tracking.
- **Messaging & Channels**: WhatsApp Cloud API, Baileys (QR-linked WhatsApp Web), Telegram Bot API.
- **CRM Entities**: Contacts, custom fields, tags, pipelines, stages, deals.
- **Workflow & Automation Engine**: Visual workflow builder, nodes, edges, leases, wait schedules, crash recovery, idempotency ledgers.
- **AI Hub & Central Agent Runtime**: AI providers, model configurations, smart model routing policies, health circuit breakers, turn budgets, prompt sandboxing.
- **RAG & Knowledge Engine**: Knowledge collections, vector embeddings (`pgvector`), document chunks, semantic retrieval.
- **Analytics & Observability**: Real-time event logging, provider metrics, delivery telemetry.
- **Security & RLS**: 100% table coverage with Row-Level Security, tenant isolation, and strict `search_path = public, pg_temp` on all `SECURITY DEFINER` functions.

---

## Deployment Options

Choose the deployment method that fits your workflow.

### Option 1: Supabase Web Dashboard (Recommended — 1 Click)

This is the fastest and most reliable method. It does not require any local CLI tools or Docker:

1. Log into your [Supabase Dashboard](https://supabase.com/dashboard).
2. Select your project: **WACRM** (Project ID: `heouczbjscsesubgezev`).
3. In the left navigation, click **SQL Editor**.
4. Click **New Query**.
5. Open the consolidated production schema file:
   [`supabase/FULL_SCHEMA_PRODUCTION.sql`](file:///c:/Users/nandu/Desktop/WHATSAPP/supabase/FULL_SCHEMA_PRODUCTION.sql)
6. Copy its entire content and paste it into the SQL Editor.
7. Click the green **Run** button.
8. Verify that the query executes successfully. All 69 migrations, tables, RLS policies, triggers, and functions are now active.

---

### Option 2: Automated Supabase CLI Push

If you prefer deploying via terminal commands, use the included helper script:

#### On Windows (PowerShell):
```powershell
# Set your Supabase database password:
$env:SUPABASE_DB_PASSWORD = "your-supabase-database-password"

# Run the deployment script:
.\scripts\push-supabase.ps1
```

Or run via npm:
```powershell
$env:SUPABASE_DB_PASSWORD = "your-supabase-database-password"
npm run db:push
```

#### On Linux / macOS (Bash):
```bash
export SUPABASE_DB_PASSWORD="your-supabase-database-password"
chmod +x scripts/push-supabase.sh
./scripts/push-supabase.sh
```

---

### Option 3: Direct Connection via `psql`

You can connect directly to your Supabase PostgreSQL database using `psql`:

```bash
psql "postgresql://postgres.[PROJECT-REF]:[DB-PASSWORD]@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?sslmode=require" \
  -f supabase/FULL_SCHEMA_PRODUCTION.sql
```

---

## Verifying the Deployment

Once deployed, verify your database from the Supabase Dashboard:

1. **Table Editor**: Ensure all key tables exist:
   - `accounts`, `profiles`, `account_members`
   - `contacts`, `conversations`, `messages`
   - `pipelines`, `stages`, `deals`
   - `flows`, `flow_runs`, `flow_run_leases`, `wait_schedules`
   - `ai_providers`, `ai_models`, `ai_routing_policies`, `ai_provider_health`
   - `knowledge_collections`, `knowledge_documents`, `knowledge_chunks`
   - `analytics_events`
2. **Database -> Extensions**: Confirm the following extensions are enabled:
   - `uuid-ossp`
   - `pgcrypto`
   - `vector`
3. **Storage Buckets**: Confirm the storage buckets exist under **Storage**:
   - `profile_avatars` (Public)
   - `flow_media` (Private / RLS protected)
   - `chat_media` (Private / RLS protected)

---

## Environment Variables Configuration

Ensure the following environment variables are configured in your production environment (e.g., `.env.production` or platform secrets):

```env
# Supabase Configuration
NEXT_PUBLIC_SUPABASE_URL=https://heouczbjscsesubgezev.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>

# Application Encryption Key (32-byte hex for AES-256-GCM)
APP_ENCRYPTION_KEY=<your-64-character-hex-string>

# Cron Job Secret
CRON_SECRET=<your-random-cron-secret>
```

