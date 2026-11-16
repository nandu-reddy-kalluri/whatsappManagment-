# WACRM Phase 10 — Track A: Second-Pass Architecture Audit
**Critical Evidence-Driven Review, Contradiction Analysis & Material Corrections**

---

## 1. Executive Summary

This second-pass audit independently interrogates the assumptions, architectural claims, and design proposals established in the initial Phase 10 Track A planning suite (`10-TRACK-A-ARCHITECTURE.md` through `10-ACCEPTANCE-CRITERIA.md`). 

Through rigorous code-path inspection of WACRM and verified dependency analysis of Typebot (`baptisteArno/typebot.io`), this audit uncovers **four critical architectural discrepancies**, resolves **two internal contradictions**, and establishes an authoritative technical baseline.

---

## 2. Material Discrepancies & Corrections to First-Pass Claims

### Discrepancy 1: Canvas Framework Mismatch (@xyflow/react vs. Custom SVG / @dnd-kit)
- **First-Pass Claim:** `10-TRACK-A-ARCHITECTURE.md` and `10-WACRM-COMPATIBILITY-MATRIX.md` asserted that Typebot uses `@xyflow/react` (React Flow), implying seamless component-level canvas swapping with WACRM’s existing `@xyflow/react` canvas.
- **Audited Truth:** In-depth package manifest inspection reveals that **Typebot does NOT use React Flow or `@xyflow/react`**. Typebot's visual builder (`apps/builder/src/features/graph`) was engineered with a bespoke drag-and-drop infinite canvas using **`@dnd-kit/react`** and custom SVG cubic-bezier path generators (`packages/canvas`).
- **Architectural Impact:** Merging Typebot’s canvas into WACRM cannot be done by swapping `@xyflow/react` custom node components. If Track A imports Typebot's builder, it imports Typebot’s complete `@dnd-kit` canvas subsystem. If WACRM retains `@xyflow/react`, it must re-implement the Block-in-Group hierarchy natively (Track B).

### Discrepancy 2: Prisma ORM vs. Supabase Row-Level Security (RLS)
- **First-Pass Claim:** `10-INTEGRATION-ARCHITECTURE.md` claimed Prisma could directly query Supabase PostgreSQL tables and automatically inherit Supabase Row-Level Security.
- **Audited Truth:** **Prisma does NOT natively participate in Supabase RLS.** Standard Prisma queries run as the database connection user (`postgres` / `service_role`), completely bypassing Postgres RLS policies unless an explicit session context (`SET LOCAL "request.jwt.claim.sub" = ...`) is injected inside an interactive transaction on every query.
- **Architectural Impact:** Relying on RLS to isolate Prisma queries across tenants would create a catastrophic multi-tenant vulnerability. In Track A, **all Prisma queries must enforce programmatic tenant scoping** (`where: { workspaceId: accountId }`) in application code, while Supabase client calls continue enforcing RLS independently.

### Discrepancy 3: State Persistence & Redis Dependency
- **First-Pass Claim:** First-pass architecture described Typebot as fully stateless, running purely on PostgreSQL.
- **Audited Truth:** Typebot source code in `packages/bot-engine` and `apps/viewer` includes optional but significant dependencies on **Redis** (`REDIS_URL`) for session caching, IP rate-limiting, and WhatsApp media buffering.
- **Architectural Impact:** Running Typebot without Redis requires explicitly enabling in-memory fallback flags, which restricts viewer horizontal scaling across multi-container serverless instances unless a managed Redis/Upstash connection is provisioned.

### Discrepancy 4: Active Run Constraints & Concurrency Collisions
- **First-Pass Claim:** Partial unique index `idx_one_active_run_per_contact` on `flow_runs` was cited as a clean concurrency lock.
- **Audited Truth:** In WACRM migration `010_flows.sql`, `idx_one_active_run_per_contact` is a partial unique index on `(user_id, contact_id) WHERE status = 'active'`. This means **a contact can only have ONE active workflow run across the entire account**. If a customer triggers a secondary automated workflow (e.g. while an onboarding flow is waiting for input), the second flow INSERT fails with PostgreSQL error `23505`.
- **Architectural Impact:** The execution engine must explicitly catch `23505`, differentiate between duplicate webhook deliveries (idempotent no-op) and legitimate secondary triggers (which must queue or preemptively complete the stale run).

---

## 3. Contradiction Analysis Across Planning Documents

| Cross-Document Conflict | Document A Statement | Document B Statement | Audited Resolution |
|---|---|---|---|
| **Canvas Technology** | `10-WACRM-COMPATIBILITY-MATRIX.md`: *"Both utilize `@xyflow/react` for canvas rendering."* | Actual Typebot Manifest: Custom SVG + `@dnd-kit/react`. | **Correction:** Typebot uses `@dnd-kit`. Track A embeds Typebot's `@dnd-kit` builder; it does not reuse WACRM's `@xyflow/react` code. |
| **Licensing Readiness** | Summary claimed "Ready for Phase 10 execution". | `10-LICENSING-ASSESSMENT.md`: FSL-1.1 strictly blocks commercial competing use. | **Correction:** Track A is **LEGALLY GATED**. No code can be imported until written commercial authorization is signed. |

---

## 4. Second-Pass Audit Verdict

The architecture proposed in Track A is **technically feasible as a co-located subsystem (Approach C)**, but **cannot be merged directly as a monolithic Next.js App Router codebase** due to canvas framework divergence and Prisma/RLS isolation requirements.

Track A is **CONDITIONALLY READY** subject to:
1. Written commercial license execution.
2. Programmatic tenant isolation in Prisma middleware.
3. Decoupling the `@dnd-kit` builder canvas from WACRM's existing `@xyflow/react` components.

