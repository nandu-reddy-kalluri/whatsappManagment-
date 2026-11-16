---
name: autonomous-phase-execution
description: Orchestrates end-to-end autonomous phase delivery across specialist agents using wave-based parallel execution, single-writer file ownership, strict integration checkpoints, independent QA/security audits, and approval-gated documentation. Triggered by 'Complete Phase <N>'.
---

# Autonomous Phase Execution System

## 1. Overview & Objective

The Autonomous Phase Execution System enables the orchestrator to execute complete engineering phases in WACRM in response to a simple command:
```text
Complete Phase <N>
```
The system manages multi-agent coordination, single-writer file boundaries, wave transitions, automated defect remediation, independent QA and security quality gates, and GSD documentation reconciliation, while strictly maintaining project safety invariants.

---

## 2. Mandatory Workflow Pipeline (11 Stages)

### Stage 1: Discovery & Scope Resolution
1. Read `.planning/ROADMAP.md` and `.planning/REQUIREMENTS.md` to identify the phase goal, target requirements, success criteria, and plans.
2. Inspect the phase directory `.planning/phases/<phase-num>-<phase-name>/` for existing `PLAN.md` files or research notes.
3. If plan files do not yet exist, construct sequential, atomic plan files (`<phase>-01-PLAN.md`, `<phase>-02-PLAN.md`, etc.) aligned with the phase success criteria.

### Stage 2: Architecture & Implementation Inspection
1. Inspect running codebase, database migrations (`supabase/migrations/`), and existing contracts relevant to the phase.
2. Identify dependencies, shared utilities, and breaking changes against existing interfaces.
3. Verify that all required database migrations are additive, backward-compatible, and use `SECURITY INVOKER` with explicit `account_id` tenant scoping.

### Stage 3: Dependency Graph & File Ownership Ledger
1. For every plan in the phase, construct a strict **File Ownership Ledger**.
2. **Rule of Exclusive Ownership:** Every file (source, test, or documentation) MUST have exactly ONE owning specialist agent.
3. Other agents may read and import the file, but NEVER modify it.
4. If an ownership conflict or ambiguous boundary is detected, pause and report a `BLOCKER: File Ownership Conflict`.

### Stage 4: Dynamic Specialist Agent Selection & Scalable Allocation
Dynamically select and spin up the exact specialist agents needed for the phase. When a phase spans multiple complex domains (e.g. database migrations, external webhooks, audio streaming, UI, policy engines, and security), the orchestrator can dynamically launch and coordinate **10 to 20 specialist subagents** across execution waves without unnecessary parallelism:
- **`lead-architect`:** System architecture, task decomposition, wave progression, interface locking, integration verification.
- **`backend-engineer`:** Database migrations (`supabase/migrations/`), Next.js App Router API routes, business services, Supabase database queries, tenant isolation.
- **`frontend-engineer`:** React components, Next.js client pages, Tailwind / Shadcn UI, accessible interactive elements.
- **`ai-engineer`:** Central Agent Runtime, LLM provider integration, voice transcription adapters, vector embeddings, hybrid retrieval, tool sandboxes.
- **`integrations-engineer`:** WhatsApp Cloud API, Meta Graph API, Webhooks, Telegram Bot API, external communication pipelines.
- **`security-engineer`:** Adversarial testing, anti-SSRF defenses, prompt injection hardening, credential encryption, tenant isolation reviews, HMAC signature audits.
- **`qa-engineer`:** Test-driven test suites, regression test audits, boundary condition analysis, test gap analysis, quality verification.
- **`code-reviewer`:** Multi-axis static analysis, standards compliance verification, and architectural drift reviews.

### Stage 5: Wave-Based Disjoint Parallel Implementation
Execute implementation plans in disciplined, staged waves:
- **Wave 1: Boundary & Interface Locking:**
  - Specialist agents create shared type files, Zod schemas, and API contracts.
  - Verified with `npx tsc --noEmit` before any downstream implementation begins.
- **Wave 2: Disjoint Parallel Implementation:**
  - Independent specialist agents implement their assigned files in parallel.
  - Agents inspect existing code, follow installed skills, and write unit tests for their deliverables.

### Stage 6: Wave 2.5 Lead Architect Integration Checkpoint
1. Lead Architect inspects all agent deliverables against the File Ownership Ledger.
2. Verifies import paths, interface adherence, and cross-module contracts.
3. Executes preliminary quality checks:
   - `npx tsc --noEmit` (0 errors)
   - `npx eslint` on changed files (0 errors)
   - Targeted unit tests on newly implemented components.

### Stage 7: Automated Defect Remediation Loop
1. If preliminary checks or audits uncover defects, compile a specific finding report with line numbers and failure output.
2. Message the **exact owning specialist agent** with remediation instructions.
3. The owning agent updates their code, re-runs targeted tests, and reports completion.
4. Lead Architect re-verifies before passing to Wave 3.

### Stage 8: Wave 3 Independent Quality & Security Audits
Dispatch parallel, independent audit agents who did not author the implementation files:
- **Specialist QA Engineer:**
  - Authors independent test suites (`*.test.ts`, `*.test.tsx`).
  - Tests boundary conditions, empty states, malformed inputs, error propagation, and full workflow simulations.
  - Verifies zero skipped tests and zero weakened assertions.
  - Issues formal QA Audit Verdict (`APPROVED` / `REJECTED`).
- **Specialist Security Engineer:**
  - Authors security penetration tests (`*.security.test.ts`).
  - Tests indirect prompt injection, delimiter breakout attacks, XML/entity breakouts, forged tool calls.
  - Verifies SSRF multi-layer defenses (DNS lookup, IP literal checks, redirect re-validation).
  - Verifies compound tenant isolation (`p_account_id` / `account_id` bindings) and deny-by-default collection/agent scoping.
  - Issues formal Security Audit Verdict (`APPROVED` / `REVISE`).

### Stage 9: Final Quality Gate Sign-Off
Run the complete workspace verification battery:
1. **TypeScript:** `npm run typecheck` (`tsc --noEmit`) $\rightarrow$ 0 errors.
2. **ESLint:** `npm run lint` $\rightarrow$ 0 errors on modified/created files.
3. **Vitest Suite:** `npm run test` $\rightarrow$ 100% test files passed, 0 failures, 0 regressions.
4. **Production Build:** `npm run build` $\rightarrow$ Next.js Turbopack build exits with code 0 (all static and dynamic routes compiled).

### Stage 10: GSD Documentation Reconciliation
Only after all quality gates pass:
1. Generate `.planning/phases/<phase>/<phase>-<plan>-SUMMARY.md` for completed plans.
2. Update `.planning/ROADMAP.md`: mark plans and phase `[x]`.
3. Update `.planning/STATE.md`: recalculate completed phase count, completed plan count, and percentage mathematically derived from `ROADMAP.md`. Document decisions, learnings, and limitations.
4. Update `.planning/REQUIREMENTS.md`: mark completed requirement codes `[x]` with status `Complete`.

### Stage 11: Comprehensive Engineering Report
Produce a structured engineering report detailing:
- Executive summary of deliverables.
- File ownership ledger and line counts.
- Remediated defects matrix.
- QA and Security audit verdicts.
- Quality gate execution logs.
- Documented limitations (e.g. synthetic vs live test oracles).
- Next phase readiness assessment.

---

## 3. Strict Safety Invariants & Approval Gates

The following actions are **STRICTLY APPROVAL-GATED** and must NEVER be performed autonomously without explicit user authorization:
1. **Remote Database Operations:** No remote SQL execution, no remote migration pushes (`supabase db push`), and no database resets (`supabase db reset`).
2. **Database Migrations:** Migrations `001–063` remain immutable. Any new migration must be strictly local and additive.
3. **Git Mutations:** No `git commit`, `git stage`/`add`, `git push`, `git reset`, `git clean`, `git checkout`, or `git restore`. All uncommitted workspace changes must be preserved intact.
4. **Destructive File Operations:** Never delete or overwrite files outside the assigned ownership ledger.
5. **Production Deployments:** No deployments to Vercel, Cloudflare, or production servers.

