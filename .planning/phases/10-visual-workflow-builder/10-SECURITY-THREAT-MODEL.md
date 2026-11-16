# WACRM Phase 10 — Track A: Security & Multi-Tenancy Threat Model
**Vulnerability Analysis, Tenant Isolation Boundaries & Security Defenses**

---

## 1. Executive Summary

Integrating Typebot into WACRM introduces critical security surfaces that do not exist in standard, isolated single-tenant chatbot deployments. As a multi-tenant platform managing sensitive customer WhatsApp/Telegram dialogues, CRM records, and encrypted AI provider keys, WACRM must enforce strict defense-in-depth across all Typebot subsystems.

This document identifies primary threat vectors and specifies concrete security mitigations.

---

## 2. Threat Matrix & Defense Specifications

| Threat Vector | Severity | Vulnerability Description | Track A Mitigation Specification |
|---|:---:|---|---|
| **Cross-Tenant Data Leakage** | **Critical** | A malicious user manipulates `workspaceId` or `typebotId` in API requests to view or edit another tenant's workflow or execution logs. | **Enforced Tenant Filtering & Supabase RLS:** Every API route verifies `is_account_member(accountId)`. Prisma queries inject `where: { workspaceId: accountId }`. PostgreSQL RLS policies enforce `auth.uid()` membership at the database row level. |
| **Server-Side Request Forgery (SSRF)** | **Critical** | Users configure Typebot HTTP Request (webhook) blocks pointing to internal cloud metadata (`169.254.169.254`), localhost (`127.0.0.1`), or private VPC endpoints. | **Mandatory SSRF Guard:** All HTTP requests executed by the engine must route through WACRM's `isDeliverableUrl()` validator (`src/lib/webhooks/ssrf.ts`). Blocks private IPv4/IPv6 ranges, loopbacks, DNS rebinding, and cloud instance metadata. |
| **Unsafe Code Execution (Script Blocks)** | **Critical** | Typebot allows custom JavaScript blocks. If executed in Node.js server context without sandboxing, attackers could access `process.env`, file systems, or database connection strings. | **Isolated V8 Sandboxing:** Server-side scripts are executed in an isolated V8 context (`isolated-vm` or quickjs) with zero access to Node globals, `process.env`, network sockets, or filesystem. Scripts have a strict 500ms timeout and 32MB memory cap. |
| **Cross-Site Scripting (XSS) in Viewer** | **High** | Malicious script tags or HTML injected into bubble text or user inputs executed in the browser context of customer-facing web chat. | **DOMPurify & Strict Markdown Encoding:** All bubble messages are sanitized with DOMPurify and escaped before HTML rendering. `dangerouslySetInnerHTML` is forbidden without sanitization. |
| **Denial of Wallet / Runaway Loops** | **High** | A workflow with a circular loop between auto-advancing blocks or AI agent blocks triggers thousands of LLM API calls, draining tenant financial quotas. | **Loop Guard & Cost Ceilings:** The engine enforces a hard cap of `MAX_STEPS_PER_TURN = 50`. Central Agent Runtime enforces a per-turn cost ceiling of `$0.10` USD (`src/lib/ai/runtime/engine.ts`). Exceeding caps immediately suspends the run. |
| **Secrets Exposure in Client Canvas** | **High** | API keys (Stripe, OpenAI, Webhook tokens) exposed in JSON payloads returned to the frontend builder. | **Encrypted Secrets & Server-Side Redaction:** All credentials stored AES-256-GCM encrypted in the database. Frontend builder receives only masked labels (`sk-proj-****`). Actual secrets are injected only in-memory on the backend at execution time. |
| **Malicious File Uploads** | **Medium** | Attackers upload malicious executables, HTML, or SVG files via Typebot file upload blocks. | **Storage Bucket Quarantine & MIME Validation:** Uploads are restricted to allowed MIME types (`image/*`, `application/pdf`, `audio/*`), validated with magic-byte inspection, assigned random UUID filenames, and stored with `Content-Disposition: attachment`. |
| **Clickjacking & Unrestricted Iframe Embeds** | **Medium** | Typebot web embeds vulnerable to clickjacking or embedded on unauthorized phishing domains. | **Frame-Ancestors CSP & Allowed Origins:** Tenant configuration allows specifying authorized embedding domains. Viewer sets `Content-Security-Policy: frame-ancestors 'self' <allowed_origins>`. |

---

## 3. Sandboxed Custom Code Execution Architecture

Typebot’s "Custom Script" logic block allows users to manipulate data with JavaScript. To prevent catastrophic container compromise:

```mermaid
flowchart LR
    WorkflowRun["Workflow Run Engine"] --> SandboxedRunner["Sandboxed Code Runner"]
    
    subgraph Sandbox["Isolated V8 Context (isolated-vm / QuickJS)"]
        direction TB
        Code["User Code: let x = {{flow.input}}..."]
        Scope["Restricted Scope: only math, string, JSON utils"]
        NoNode["BLOCKED: process, require, fetch, fs, child_process"]
    end
    
    SandboxedRunner --> Sandbox
    Sandbox -->|Execution ≤ 500ms| Result["Evaluated Output Variable"]
    Sandbox -.->|Timeout / Access Violation| Error["Execution Terminated & Logged"]
```

---

## 4. Multi-Tenant Row-Level Security (RLS) Blueprint

In addition to application-level checks, PostgreSQL enforces tenant isolation via Supabase RLS:

```sql
-- Security Policy Blueprint for Typebot Tables in Supabase PostgreSQL

-- Enable RLS on all Typebot tables
ALTER TABLE typebot_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE typebot_results ENABLE ROW LEVEL SECURITY;

-- 1. Tenants can only view workflows belonging to their account
CREATE POLICY "Tenants view own workflows"
  ON typebot_workflows FOR SELECT
  USING (is_account_member(workspace_id));

-- 2. Only agents or admins can create/update workflows
CREATE POLICY "Agents and admins manage workflows"
  ON typebot_workflows FOR ALL
  USING (is_account_member(workspace_id, 'agent'));

-- 3. Execution results scoped strictly to account members
CREATE POLICY "Tenants view own execution results"
  ON typebot_results FOR SELECT
  USING (is_account_member(workspace_id));
```

---

## 5. Audit Logging & Compliance

All sensitive workflow operations are recorded in WACRM's structured audit logs:
- Workflow published or modified: records `user_id`, `account_id`, `flow_id`, timestamp, and diff summary.
- Custom script execution error: records execution timeout or sandboxing violation.
- Human handoff escalation: records customer transfer reason and timestamps in `contact_timeline_events`.

