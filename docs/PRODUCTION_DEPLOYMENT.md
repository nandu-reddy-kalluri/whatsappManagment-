# WACRM Production Deployment Guide
**Target System:** WACRM Enterprise Multi-Channel AI Customer Relationship Platform  
**Target Architecture:** Next.js 16 (App Router) + Supabase (PostgreSQL 15+ / pgvector) + Node.js 20+ LTS  
**Security Level:** Production / Enterprise Grade (OWASP ASVS Level 2 Hardened)

---

## 1. System Architecture Overview

WACRM is structured into four primary deployment tiers:

```
[ Ingress / Edge Proxy ] (Cloudflare / NGINX / Caddy with TLS 1.3)
       │
       ▼
[ Web & API Application Tier ] (Next.js 16 Standalone Server / Node.js 20 LTS)
       │  ├─ Webhook Handlers (Meta Cloud API, Telegram, Baileys Webhook)
       │  ├─ Central Agent Runtime (CAR) & Smart Model Routing
       │  ├─ Visual Workflow Builder Engine
       │  └─ REST / App APIs
       │
       ├─────────────────────────────────┐
       ▼                                 ▼
[ Baileys Worker Daemon ]     [ Database & Storage Tier ]
(PM2 / systemd Worker)         (Supabase Managed PostgreSQL 15+ & pgvector)
  - WebSockets to WhatsApp       - 69 RLS-Protected Schemas
  - Session Store                - Row Level Security (RLS) on all tenant tables
  - Ingress Forwarding           - AES-256-GCM Encrypted Credentials
```

---

## 2. Prerequisites & Server Requirements

### Minimum Hardware Sizing
- **Web / API Server (Next.js Standalone):**
  - CPU: 2 vCPUs (x86_64 or ARM64)
  - RAM: 4 GB
  - Disk: 20 GB SSD
- **Baileys Worker Daemon (if running self-hosted WhatsApp Web):**
  - CPU: 1 vCPU
  - RAM: 2 GB (WebSocket connection state & Baileys multi-device store)
  - Disk: 10 GB SSD
- **Database (Supabase PostgreSQL):**
  - Compute: Small or Medium tier (at least 2 vCPUs, 4GB RAM)
  - Extensions required: `pgcrypto`, `uuid-ossp`, `vector` (pgvector 0.7+)

### Software Dependencies
- **Node.js:** >=22.12.0 LTS (Node 22 LTS or Node 24, matching package.json engines)
- **Package Manager:** npm v10+ (or pnpm v9+)
- **Process Manager:** PM2 (`npm install -g pm2`) or Linux systemd
- **Edge Reverse Proxy:** NGINX 1.24+, Caddy 2.8+, or Cloudflare Enterprise/Pro

---

## 3. Environment Variables Reference

Create a strictly guarded `.env.production` file on the production host. Ensure permissions are `600` (`chmod 600 .env.production`).

### 3.1 Database & Core Authentication
```bash
# Supabase Database & Auth
NEXT_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co"
NEXT_PUBLIC_SUPABASE_ANON_KEY="<public-anon-key>"
SUPABASE_SERVICE_ROLE_KEY="<service-role-admin-key>" # NEVER expose to client
DATABASE_URL="postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require"

# Application Base URLs
NEXT_PUBLIC_APP_URL="https://crm.yourdomain.com"
NEXTAUTH_SECRET="<random-64-character-hex-string>"
```

### 3.2 Master Security & Encryption
```bash
# AES-256-GCM Master Key for credential encryption (exactly 32 bytes / 64 hex characters)
# Generate using: openssl rand -hex 32
ENCRYPTION_KEY="<64-hex-character-master-key>"
```

### 3.3 Messaging Channel Credentials & Webhooks
```bash
# Meta / WhatsApp Cloud API
WHATSAPP_APP_ID="<meta-app-id>"
WHATSAPP_APP_SECRET="<meta-app-secret>"
WHATSAPP_WEBHOOK_VERIFY_TOKEN="<random-secure-webhook-verify-token>"
WHATSAPP_SYSTEM_USER_ACCESS_TOKEN="<meta-system-user-token>"

# Telegram Bot API
TELEGRAM_BOT_WEBHOOK_SECRET="<random-secure-secret-token>"

# Baileys Multi-Device Worker
BAILEYS_AUTH_STATE_DIR="/var/lib/wacrm/baileys-sessions"
BAILEYS_INTERNAL_PORT="3001"
BAILEYS_INTERNAL_SECRET="<random-32-char-secret>"
```

### 3.4 Wait Scheduler & Automation Cron
```bash
# Cron Execution Secret (Used by /api/flows/cron and /api/automations/cron)
AUTOMATION_CRON_SECRET="<random-64-character-token>"
CRON_SECRET="<random-64-character-token>"
```

### 3.5 AI Provider Defaults & Fallbacks (Optional Default Fallbacks)
```bash
OPENAI_API_KEY="sk-proj-..."
ANTHROPIC_API_KEY="sk-ant-..."
GEMINI_API_KEY="AIzaSy..."
DEEPSEEK_API_KEY="sk-..."
GROQ_API_KEY="gsk_..."
```

---

## 4. Database Setup & Migrations Execution

All 69 migrations in `supabase/migrations/` (from `001_initial_schema.sql` through `071_analytics_and_monitoring.sql`) must be applied sequentially.

### Automated Migration Execution via Supabase CLI
```bash
# 1. Login to Supabase CLI
supabase login

# 2. Link your production project
supabase link --project-ref <project-ref>

# 3. Apply all migrations in order
supabase db push
```

### Verification Query
Execute the following verification query via Supabase SQL Editor or `psql` to verify table RLS protection:

```sql
SELECT
  tablename,
  rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'accounts', 'profiles', 'contacts', 'conversations',
    'messages', 'flows', 'flow_runs', 'ai_providers',
    'ai_provider_credentials', 'ai_routing_policies',
    'ai_routing_decisions', 'ai_usage_log', 'analytics_events',
    'analytics_daily_metrics', 'analytics_budget_alerts'
  );
```
*Expected Result:* All rows MUST return `rowsecurity = true`.

---

## 5. Building & Deploying the Next.js Application

### 5.1 Standalone Production Build
The application is pre-configured with Next.js Standalone build mode.

```bash
# Install production dependencies
npm ci

# Typecheck and run automated test gate
npx tsc --noEmit
npm test

# Build production bundle
npm run build
```

The build output will be generated in `.next/standalone/`.

### 5.2 PM2 Process Configuration (`ecosystem.config.js`)
Create `ecosystem.config.js` in the project root:

```javascript
module.exports = {
  apps: [
    {
      name: 'wacrm-web',
      script: '.next/standalone/server.js',
      instances: 'max',
      exec_mode: 'cluster',
      env_production: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      exp_backoff_restart_delay: 100,
      max_memory_restart: '1500M',
    },
    {
      name: 'wacrm-baileys-worker',
      script: 'node_modules/tsx/dist/cli.mjs',
      args: 'worker/baileys-worker.ts',
      interpreter: 'node',
      instances: 1, // Single instance required for WebSocket state consistency
      exec_mode: 'fork',
      env_production: {
        NODE_ENV: 'production',
        PORT: 3001,
      },
      restart_delay: 5000,
      max_memory_restart: '1000M',
    },
  ],
};
```

### 5.3 Launch Application
```bash
# Start processes via PM2
pm2 start ecosystem.config.js --env production

# Save PM2 process list and configure auto-start on boot
pm2 save
pm2 startup
```

---

## 6. Wait Scheduler & Flow Resumption Cron Configuration

WACRM's visual workflow engine relies on durable wait nodes, lease recovery, and stale run timeout sweeps handled by `GET /api/flows/cron`. A recurring cron job must invoke this endpoint every minute.

### Crontab Setup (`crontab -e`)
```cron
# WACRM Flow Wait Scheduler & Stale Timeout Sweep (Every 1 minute)
* * * * * curl -X GET https://crm.yourdomain.com/api/flows/cron \
  -H "x-cron-secret: ${AUTOMATION_CRON_SECRET}" \
  --silent --fail --max-time 50 >> /var/log/wacrm/wait-scheduler.log 2>&1
```

---

## 7. Reverse Proxy & SSL Configuration (NGINX Example)

```nginx
server {
    listen 80;
    server_name crm.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name crm.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/crm.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/crm.yourdomain.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    # Anti-DDoS & Buffer Caps
    client_max_body_size 25M;
    client_body_buffer_size 128k;

    # Security Headers (OWASP)
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Content-Security-Policy "default-src 'self' https: data: 'unsafe-inline' 'unsafe-eval';" always;

    # Webhook Ingress Path
    location /api/webhooks/ {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 30s;
        proxy_connect_timeout 5s;
    }

    # Main Application
    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

---

## 8. Post-Deployment Verification Checklist

1. [ ] **Health Endpoint:** Verify `curl -I https://crm.yourdomain.com/api/health` returns `HTTP 200 OK`.
2. [ ] **Provider Health & Canary Circuit:** Verify `curl https://crm.yourdomain.com/api/health/providers` displays valid JSON status for all configured AI providers.
3. [ ] **Webhook Validation:** Send a test payload to Meta Cloud API webhook endpoint with invalid HMAC signature; confirm immediate `HTTP 401 Unauthorized` rejection.
4. [ ] **SSRF Firewall:** Verify external webhook simulator cannot target RFC 1918 or `169.254.169.254` IP addresses.
5. [ ] **Wait Scheduler:** Verify `/var/log/wacrm/wait-scheduler.log` logs `{ claimed: 0, resumed: 0 }` with HTTP 200.
6. [ ] **Multi-Tenant Data Check:** Create two test accounts, ensure zero cross-tenant data leakage in message histories or contact lists.

