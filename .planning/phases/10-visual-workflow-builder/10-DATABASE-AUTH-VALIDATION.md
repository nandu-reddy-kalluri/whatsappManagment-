# WACRM Phase 10 — Track A: Database & Authentication Validation
**Prisma-Supabase Co-location, Connection Pooling, Multi-Tenant RLS & JWT Bridge**

---

## 1. Executive Summary

This document validates the database co-location architecture and authentication bridge required to run **Typebot** securely within WACRM’s **Supabase PostgreSQL** infrastructure. It resolves the dual-database access challenge (Prisma + Supabase PostgREST), establishes tenant isolation guardrails, and specifies the token exchange mechanism.

---

## 2. Database Co-Location & Schema Architecture

Track A avoids managing two separate database instances by hosting Typebot tables inside WACRM’s existing Supabase PostgreSQL instance:

```sql
-- Schema Isolation Strategy: Dedicated 'typebot' PostgreSQL schema
CREATE SCHEMA IF NOT EXISTS typebot;

-- Relational Bridge: Workspaces map 1:1 to WACRM accounts
ALTER TABLE typebot."Workspace"
  ADD CONSTRAINT fk_typebot_workspace_account
  FOREIGN KEY (id) REFERENCES public.accounts(id) ON DELETE CASCADE;

-- WACRM Flow Sync Trigger: Keep public.flows and typebot."Typebot" in sync
CREATE OR REPLACE FUNCTION public.sync_typebot_workflow_meta()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.flows (id, account_id, name, description, status, trigger_type, created_at, updated_at)
  VALUES (NEW.id::uuid, NEW."workspaceId"::uuid, NEW.name, 'Typebot Visual Workflow', 'active', 'keyword', NEW."createdAt", NEW."updatedAt")
  ON CONFLICT (id) DO UPDATE
  SET name = EXCLUDED.name, updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

---

## 3. Resolving the Dual Database Access Hazard (Prisma vs. Supabase RLS)

### 3.1 The Vulnerability
Supabase client (`@supabase/supabase-js`) enforces PostgreSQL Row-Level Security based on `auth.uid()`. However, **Prisma connects directly over PostgreSQL TCP** using a database role (e.g. `postgres`), which has `BYPASSRLS` privileges. If a developer runs `prisma.typebot.findUnique({ where: { id } })` without checking `workspaceId`, a tenant could read another tenant's workflow definition.

### 3.2 The Mandatory Mitigation: Prisma Tenant Middleware
All Prisma operations must pass through a strict tenant-enforcing client extension:

```typescript
// packages/typebot-db/src/client.ts
import { PrismaClient } from '@prisma/client';

export function createScopedPrismaClient(accountId: string) {
  const basePrisma = new PrismaClient({
    datasourceUrl: process.env.SUPABASE_POOLER_URL,
  });

  return basePrisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // Models scoped by workspaceId
          const workspaceModels = ['Typebot', 'Result', 'Credentials', 'CustomDomain'];
          if (workspaceModels.includes(model)) {
            if (operation === 'findMany' || operation === 'findFirst' || operation === 'count') {
              args.where = { ...args.where, workspaceId: accountId };
            } else if (operation === 'create') {
              args.data = { ...args.data, workspaceId: accountId };
            } else if (operation === 'update' || operation === 'delete') {
              args.where = { ...args.where, workspaceId: accountId };
            }
          }
          return query(args);
        },
      },
    },
  });
}
```

---

## 4. Connection Pooling & Transaction Management

1. **Supabase Pooler Integration:** Prisma is strictly configured to use Supabase’s Supavisor / PgBouncer transaction pooler:
   - Connection URL: `postgresql://postgres.[REF]:[PASSWORD]@[HOST]:6543/postgres?pgbouncer=true&connection_limit=10`
   - Direct connection (`port 5432`) is restricted exclusively to running Prisma schema migrations during deployment.
2. **Interactive Transaction Safety:** Because PgBouncer in transaction mode does not support session-level prepared statements, Prisma’s `previewFeatures = ["relationJoins"]` is optimized, and prepared statements are disabled via `pgbouncer=true`.

---

## 5. Authentication Bridge Specification (Supabase $\leftrightarrow$ Typebot)

```mermaid
sequenceDiagram
    autonumber
    actor User as WACRM User (Browser)
    participant Shell as WACRM Next.js Shell (/flows/[id]/edit)
    participant AuthAPI as POST /api/auth/typebot-token
    participant SupabaseAuth as Supabase Auth Service
    participant Builder as Typebot Builder Subsystem

    User->>Shell: Navigates to Edit Workflow
    Shell->>SupabaseAuth: Verify Session Cookie (@supabase/ssr)
    SupabaseAuth-->>Shell: Session Valid (userId, accountId, role)
    Shell->>AuthAPI: Request Typebot Session Token
    Note over AuthAPI: Signs HMAC-SHA256 JWT (exp: 15 mins)
    AuthAPI-->>Shell: Returns { typebotToken }
    Shell->>Builder: Mounts Canvas with Authorization Bearer
    Builder->>Builder: Decodes Token & Injects accountId into Scoped Prisma
```

### Token Security Specifications
- **Algorithm:** `HS256` using `AUTH_ENCRYPTION_SECRET` (minimum 32 random bytes).
- **Claims:**
  - `sub`: WACRM User UUID
  - `account_id`: WACRM Tenant UUID (`workspaceId`)
  - `role`: `'admin'` | `'agent'`
  - `aud`: `'typebot-builder'`
  - `exp`: 900 seconds (15-minute sliding window with silent refresh).
- **Revocation:** Account membership status (`is_account_member`) is verified upon token issuance; disabled accounts cannot obtain refresh tokens.

---

## 6. Active Run Constraint Analysis & Multi-Workflow Concurrency

In WACRM migration `010_flows.sql`:
```sql
CREATE UNIQUE INDEX idx_one_active_run_per_contact
  ON flow_runs(user_id, contact_id)
  WHERE status = 'active';
```

### Technical Validation & Resolution
- **Behavior:** This index guarantees that a contact can only be actively progressing through ONE interactive workflow run at any given moment.
- **Handling Multi-Workflow Accounts:**
  - If Contact X is in an active onboarding flow awaiting button selection, and Contact X sends a keyword matching an FAQ flow:
  - The runner catches the PostgreSQL unique constraint violation (`23505`).
  - Instead of crashing, the runner invokes `handleRunConflict()`:
    1. If the new incoming message is a duplicate delivery of the current step: return cached step response (idempotent deduplication).
    2. If the message matches an explicit high-priority intent / exit keyword (e.g. `'menu'`, `'cancel'`, `'agent'`): cancel the existing run (`status = 'cancelled'`) and start the new requested workflow.
    3. Otherwise: reprompt the user for the current active flow step.

