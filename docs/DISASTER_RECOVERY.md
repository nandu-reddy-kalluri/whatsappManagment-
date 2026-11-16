# WACRM Disaster Recovery Runbook & Incident Response Plan
**System:** WACRM Enterprise Multi-Channel AI Platform  
**Target SLAs:** RPO (Recovery Point Objective) $\le$ 15 minutes | RTO (Recovery Time Objective) $\le$ 1 hour  
**Classification:** Confidential / Operational Security  

---

## 1. Incident Classification & Severity Matrix

| Severity | Definition | Examples | Max Response Time | Target Resolution |
| :--- | :--- | :--- | :--- | :--- |
| **SEV-1 (Critical)** | Entire platform outage, data loss risk, active credential breach, or all messaging ingress broken | Database corruption, leaked encryption key, full webhook ingress failure | 15 minutes | $\le$ 1 hour |
| **SEV-2 (Major)** | Major channel down, AI provider outage with broken fallback, or workflow engine stall | WhatsApp Cloud API webhook rejecting messages, wait scheduler crashed | 30 minutes | $\le$ 2 hours |
| **SEV-3 (Minor)** | Degraded performance, single model rate-limited, single tenant issue | DeepSeek 429 rate limit tripping circuit, analytics export delay | 1 hour | $\le$ 8 hours |
| **SEV-4 (Low)** | Non-blocking UI glitch, minor logging discrepancy | Formatting anomaly in metrics chart | 4 hours | Next release |

---

## 2. Database Recovery Procedures

### 2.1 Point-in-Time Recovery (PITR) via Supabase Dashboard / CLI
Supabase provides Continuous Write-Ahead Log (WAL) archiving for Point-in-Time Recovery (PITR) with up to 7-30 days retention.

#### When to use:
- Accidental tenant data deletion or schema corruption.
- Malicious database tampering.

#### Procedure:
1. Identify the exact UTC timestamp immediately prior to the incident (e.g., `2026-11-12T14:32:00Z`).
2. Log into the Supabase Management Console: `https://supabase.com/dashboard/project/<project-ref>/settings/database`.
3. Navigate to **Backups** $\rightarrow$ **Point in Time Recovery**.
4. Select the target timestamp and initiate **Restore to new project** or **Restore in-place**.
5. If restored to a new project:
   - Update `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` in `.env.production`.
   - Restart web processes: `pm2 reload ecosystem.config.js --env production`.
6. Verify table integrity and run count:
   ```sql
   SELECT count(*) FROM accounts;
   SELECT count(*) FROM messages;
   SELECT count(*) FROM flow_runs WHERE status = 'active';
   ```

### 2.2 Manual Logical Backup & Restore (`pg_dump` / `pg_restore`)
Daily encrypted logical dumps are written to offsite S3 / GCS buckets (`s3://wacrm-backups/daily/`).

#### Restoration Command:
```bash
# 1. Download latest daily dump
aws s3 cp s3://wacrm-backups/daily/wacrm-latest.dump.enc /tmp/
openssl enc -d -aes-256-cbc -in /tmp/wacrm-latest.dump.enc -out /tmp/wacrm-latest.dump -k "${BACKUP_ENCRYPTION_SECRET}"

# 2. Restore schema and data into target database
pg_restore -v --clean --if-exists --no-owner --no-privileges \
  -d "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require" \
  /tmp/wacrm-latest.dump

# 3. Clean up plaintext dump from /tmp
shred -u /tmp/wacrm-latest.dump
```

---

## 3. Workflow Engine Worker Crash Recovery

### 3.1 Architecture of Crash Recovery
WACRM's visual workflow engine utilizes atomic monotonic fencing tokens (`transition_seq`) and durable wait leases (`__wait_lease`).
If a scheduler worker crashes during execution of a waiting flow:
1. The lease timestamp `__wait_lease.lease_expires_at` (TTL: 60s) will expire naturally.
2. The periodic wait scheduler cron (`/api/cron/flows/resume-waiting`) detects any active run whose `wake_at <= now()` or whose lease has expired.
3. The recovering worker claims a new atomic lease, increments `transition_seq`, and resumes execution from the exact current node without duplicating side-effects.

### 3.2 Manual Scheduler Trigger & Stuck Run Reconciliation
If cron failed or server crashed, manually invoke the resume endpoint:

```bash
# Force resume all due waiting flows and sweep stale abandoned runs
curl -X GET https://crm.yourdomain.com/api/flows/cron \
  -H "x-cron-secret: ${AUTOMATION_CRON_SECRET}"
```

### 3.3 Diagnostic Query for Stuck Runs
To identify any runs stuck in active state without a wake timer or with expired leases:

```sql
SELECT
  id,
  account_id,
  status,
  current_node_key,
  transition_seq,
  wake_at,
  vars->'__wait_lease' AS wait_lease,
  last_advanced_at
FROM flow_runs
WHERE status = 'active'
  AND (wake_at IS NULL OR wake_at < NOW() - INTERVAL '10 minutes')
  AND (vars->'__wait_lease'->>'lease_expires_at' IS NOT NULL 
       AND (vars->'__wait_lease'->>'lease_expires_at')::timestamptz < NOW())
ORDER BY last_advanced_at ASC;
```

---

## 4. Master Encryption Key Rotation Runbook

If the master AES-256-GCM encryption key (`ENCRYPTION_KEY`) is compromised or requires periodic rotation (e.g. annual compliance):

### 4.1 Master Key Rotation Procedure
WACRM supports zero-downtime dual-key migration.

1. Generate a new 256-bit (32-byte) hex-encoded key:
   ```bash
   NEW_KEY=$(openssl rand -hex 32)
   echo "New Key: $NEW_KEY"
   ```
2. Set `OLD_ENCRYPTION_KEY` to the current key, and set `NEW_ENCRYPTION_KEY` to the newly generated key in the environment.
3. Perform a safe dry-run simulation first to verify decryptability:
   ```bash
   npx tsx scripts/rotate-encryption-key.ts \
     --old-key="${OLD_ENCRYPTION_KEY}" \
     --new-key="${NEW_ENCRYPTION_KEY}" \
     --dry-run
   ```
4. Execute the live re-encryption script:
   ```bash
   npx tsx scripts/rotate-encryption-key.ts \
     --old-key="${OLD_ENCRYPTION_KEY}" \
     --new-key="${NEW_ENCRYPTION_KEY}"
   ```
5. The script:
   - Fetches all records from `whatsapp_config`, `ai_config`, and `ai_providers`.
   - Decrypts each secret using the old key with authentication tag verification.
   - Encrypts each secret using a fresh 96-bit random IV and the new key with AES-256-GCM.
   - Updates records atomically.
6. Once complete, set `ENCRYPTION_KEY="${NEW_ENCRYPTION_KEY}"`, unset `OLD_ENCRYPTION_KEY`, and reload the application:
   ```bash
   pm2 reload wacrm-web
   ```

### 4.2 Rollback Runbook (Emergency Recovery)
If an operational issue arises immediately following key rotation, rollback is completely reversible:
```bash
# Revert secrets back to original encryption key
npx tsx scripts/rotate-encryption-key.ts \
  --old-key="${NEW_ENCRYPTION_KEY}" \
  --new-key="${OLD_ENCRYPTION_KEY}"

# Restore original environment variable and restart
export ENCRYPTION_KEY="${OLD_ENCRYPTION_KEY}"
pm2 reload wacrm-web
```

---

## 5. Circuit Breaker Manual Overrides

When an upstream AI provider (e.g., Anthropic or OpenAI) experiences a transient outage, WACRM's circuit breaker opens automatically to prevent user message stalls and routes traffic to healthy alternatives (e.g., DeepSeek, Gemini).

If the upstream provider recovers before the 60-second cooldown or single-canary probe occurs, an administrator can manually reset the circuit.

### 5.1 Reset Single Provider Circuit via SQL
```sql
UPDATE ai_provider_health
SET
  status = 'healthy',
  consecutive_failures = 0,
  circuit_open_until = NULL,
  canary_lease_until = NULL,
  last_error = NULL,
  updated_at = NOW()
WHERE account_id = '<target-account-id>'
  AND provider_key = 'anthropic';
```

### 5.2 Reset All Provider Circuits Globally for an Account
```sql
UPDATE ai_provider_health
SET
  status = 'healthy',
  consecutive_failures = 0,
  circuit_open_until = NULL,
  canary_lease_until = NULL,
  updated_at = NOW()
WHERE account_id = '<target-account-id>';
```

---

## 6. Messaging Channel Disconnection Recovery

### 6.1 Meta / WhatsApp Cloud API Disconnection
- **Symptom:** Inbound messages stop arriving; Meta Graph API returns `401 Unauthorized` or `400 Bad Request`.
- **Resolution:**
  1. Verify the System User Access Token in Meta Business Manager.
  2. If expired or revoked, generate a new System User Token with permissions `whatsapp_business_messaging`, `whatsapp_business_management`.
  3. Re-subscribe the Webhook URL in Meta App Dashboard:
     - URL: `https://crm.yourdomain.com/api/webhooks/whatsapp`
     - Verify Token: Matches `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
     - Webhook fields: `messages`, `message_template_status_update`.

### 6.2 Baileys Multi-Device Worker Disconnection
- **Symptom:** Baileys worker status logs `connection.update: close` with status code 401 (logged out) or 515 (restart required).
- **Resolution:**
  1. If restart required:
     ```bash
     pm2 restart wacrm-baileys-worker
     ```
  2. If logged out (401), clear corrupted session tokens and re-scan QR code:
     ```bash
     rm -rf /var/lib/wacrm/baileys-sessions/<account-id>/*
     pm2 restart wacrm-baileys-worker
     ```
  3. Navigate to UI (`/settings/channels/baileys`) and scan the new pairing QR code.

### 6.3 Telegram Bot API Disconnection
- **Symptom:** Inbound Telegram messages stop; webhook reports `403 Forbidden: bot was blocked by the user` or invalid webhook.
- **Resolution:**
  1. Re-register the webhook with Telegram Bot API:
     ```bash
     curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
       -d "url=https://crm.yourdomain.com/api/webhooks/telegram" \
       -d "secret_token=<TELEGRAM_BOT_WEBHOOK_SECRET>"
     ```
  2. Confirm webhook status:
     ```bash
     curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"
     ```

---

## 7. Disaster Recovery Testing & Drill Schedule

To guarantee production readiness and compliance:
- **Bi-Weekly:** Automated test suite regression pass (`npm test`) on staging.
- **Monthly:** Point-in-Time Recovery test restoration to an isolated staging environment.
- **Quarterly:** Simulated provider circuit trip and canary recovery failover test.
- **Annual:** Full master encryption key rotation drill using `rotate-provider-keys.ts`.

