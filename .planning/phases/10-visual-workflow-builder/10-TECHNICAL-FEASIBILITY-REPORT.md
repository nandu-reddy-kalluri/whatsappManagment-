# WACRM Phase 10 — Track A: Technical Feasibility Report
**Engineering Feasibility, Adaptation Requirements & Integration Risk Analysis**

---

## 1. Executive Summary

Track A (Full Typebot Integration) is **technically feasible**, provided it is implemented as a **loosely coupled, co-located Hybrid Subsystem (Approach C)** rather than an in-place code merge. 

Directly copying Typebot source files into WACRM’s `src/app` directory is **infeasible** due to architectural collisions between Tailwind v4 and Tailwind v3, canvas library conflicts (`@xyflow/react` vs `@dnd-kit`), and incompatible authentication conventions (Supabase Auth vs NextAuth). However, structuring Typebot as dedicated internal packages (`packages/typebot-builder`, `packages/typebot-engine`) sharing a single Supabase PostgreSQL instance via clean RPC/API bridges is completely achievable.

---

## 2. Package-by-Package Feasibility Analysis

### 2.1 Packages Integrable with Zero / Minimal Modification
1. **`packages/schemas` (100% Feasible):** Pure TypeScript Zod schemas defining groups, blocks, variables, edges, and themes. Can be imported directly into WACRM for full type safety.
2. **`packages/forge` (100% Feasible):** Typebot’s declarative integration SDK. Provides clean contracts to define custom WACRM blocks (AI Agent, CRM lookup, Handoff) with automatic form generation.
3. **`packages/lib` (95% Feasible):** Common string manipulation, math, and date helpers. Easily imported.

### 2.2 Packages Requiring Custom Adaptation & Bridges
1. **`packages/db` (Prisma ORM):**
   - *Challenge:* WACRM uses `@supabase/supabase-js` and native PostgreSQL RLS. Introducing Prisma creates a second database access layer.
   - *Adaptation:* Configure Prisma to generate a lightweight client pointing to the Supabase database. Add Prisma extension middleware to automatically inject `workspaceId: accountId` into every query, preventing cross-tenant leakage.
2. **`packages/bot-engine` (Execution Engine):**
   - *Challenge:* Out of the box, `bot-engine` is designed for web chat responses.
   - *Adaptation:* Implement a **Channel Dispatcher Hook** in `packages/bot-engine/src/executeGroup.ts`. When a bubble or input block executes, instead of streaming HTML over WebSockets, the engine translates the block into WhatsApp Cloud API interactive JSON or Telegram HTML and dispatches it via WACRM’s channel adapters.
3. **`apps/builder` (Visual Editor UI):**
   - *Challenge:* Standalone navigation chrome, NextAuth login screens, and Tailwind 3 styling.
   - *Adaptation:* Strip the top-level Typebot navigation header; mount the builder canvas component inside WACRM’s Next.js App Router shell under `/flows/[id]/edit`. Wrap canvas in a scoped CSS container (`.typebot-canvas-scope`).

---

## 3. High-Priority Technical Risks & Mitigations

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
|---|:---:|:---:|---|
| **Prisma Pool Exhaustion** | Critical | High | Supabase serverless environments suffer connection exhaustion under direct Prisma connections. **Mitigation:** Force Prisma to connect through Supabase Transaction Pooler (`port 6543`) with `pgbouncer=true` and `connection_limit=10`. |
| **Tailwind 4 vs Tailwind 3 CSS Clash** | High | High | WACRM uses Tailwind CSS v4 (`@tailwindcss/postcss`); Typebot uses Tailwind v3. Merging them causes CSS variable overrides. **Mitigation:** Compile Typebot builder CSS into an isolated, prefixed CSS bundle (`.tw-typebot`). |
| **Prisma Bypassing Supabase RLS** | Critical | High | Prisma runs as database superuser/postgres role, bypassing RLS. **Mitigation:** Implement strict tenant-scoping Prisma middleware: reject any query missing `workspaceId`. |
| **Channel State Desynchronization** | High | Medium | Customer sends messages while bot engine is executing an external AI call. **Mitigation:** Enforce optimistic row locking (`transition_seq` on `flow_runs`) and WACRM inbound deduplication cache. |

---

## 4. Feasibility Verdict

- **Feasibility Score:** **8.5 / 10**
- **Conclusion:** Track A is technically viable under the Hybrid Subsystem model. It delivers enterprise-grade visual workflow automation without rewriting Typebot’s engine, while elevating it with WACRM’s Central Agent Runtime and omnichannel infrastructure.

