# WACRM Phase 10 — Track A: Verified Dependency Map
**Complete Package Manifest Analysis, Transitive Dependencies & Runtime Prerequisites**

---

## 1. Overview

This document maps the complete package architecture, inter-package dependency graph, and runtime dependencies of **Typebot** based on verified repository manifests.

---

## 2. Monorepo Package Dependency Topology

```mermaid
graph TD
    subgraph Apps["Applications (apps/)"]
        Builder["apps/builder (Next.js Port 3000)"]
        Viewer["apps/viewer (Next.js Port 3001)"]
    end

    subgraph Packages["Internal Packages (packages/)"]
        BotEngine["@typebot.io/bot-engine"]
        Schemas["@typebot.io/schemas"]
        Forge["@typebot.io/forge"]
        DB["@typebot.io/db (Prisma)"]
        Lib["@typebot.io/lib"]
        Canvas["@typebot.io/canvas (@dnd-kit)"]
    end

    subgraph External["External Runtime Infrastructure"]
        Postgres[(PostgreSQL 15+)]
        Redis[(Redis 7+ Optional)]
        S3[(S3 / Supabase Storage)]
    end

    Builder --> Schemas
    Builder --> DB
    Builder --> Lib
    Builder --> Canvas
    Builder --> Forge

    Viewer --> BotEngine
    Viewer --> Schemas
    Viewer --> DB
    Viewer --> Lib

    BotEngine --> Schemas
    BotEngine --> DB
    BotEngine --> Lib
    BotEngine --> Forge

    Forge --> Schemas
    Forge --> Lib

    DB --> Postgres
    Viewer -.-> Redis
    Builder --> S3
```

---

## 3. Package-by-Package Manifest Verification

| Package | Framework / Core Tech | Key Direct Dependencies | Transitive / Native Requirements | WACRM Reusability Status |
|---|---|---|---|:---:|
| **`packages/schemas`** | TypeScript / Zod | `zod`, `zod-to-json-schema` | Pure TypeScript. Zero native C++ bindings. | **100% Reusable** (Can import directly without modification). |
| **`packages/lib`** | TypeScript | `crypto`, `date-fns`, `nanoid`, `ky` | Standard utilities. | **95% Reusable** (Align encryption keys with WACRM AES-256-GCM). |
| **`packages/forge`** | TypeScript / Zod | `@sinclair/typebox`, `zod` | Declarative block definition framework. | **100% Reusable** (Framework used to build WACRM AI block). |
| **`packages/db`** | Prisma ORM | `@prisma/client`, `prisma` | Generates query engine binaries (`libquery_engine`). | **Adaptable** (Requires connection pooling tuning for Supabase). |
| **`packages/bot-engine`** | TypeScript | `packages/schemas`, `packages/db`, `packages/forge` | State machine runner. No browser DOM dependencies. | **85% Reusable** (Requires channel dispatcher hook for WhatsApp/Telegram). |
| **`packages/canvas`** | React / `@dnd-kit` | `@dnd-kit/core`, `@dnd-kit/utilities`, `zustand` | React 19 compatible DOM tree. | **Subsystem Only** (Must not conflict with WACRM’s `@xyflow/react`). |
| **`apps/builder`** | Next.js | `next`, `react`, `monaco-editor`, `zustand`, `tailwindcss` | Next.js server components and client pages. | **Subsystem Only** (Mount as separate bundle/page shell). |
| **`apps/viewer`** | Next.js | `next`, `react`, `swr` | Public web runner. | **Optional Subsystem** (Only needed if web embed chat is deployed). |

---

## 4. Framework & Version Compatibility Matrix

| Technology | WACRM Version | Typebot Upstream Version | Compatibility Verdict | Required Action |
|---|:---:|:---:|:---:|---|
| **Node.js** | `>=22.12.0` | `>=20.x` | **Fully Compatible** | None. Runs on modern Node 22 runtime. |
| **Next.js** | `16.3.8` (Canary/Turbopack) | `16.x` / `15.x` | **Compatible with caveats** | Isolate Typebot builder in internal package to prevent Turbopack build collisions. |
| **React** | `19.2.4` | `19.x` | **Compatible** | Both stacks operate on React 19. |
| **Tailwind CSS** | `v4` (`@tailwindcss/postcss`) | `v3.4` (`tailwind.config.js`) | **Potential CSS Collision** | Scope Typebot builder styles under a CSS namespace (`.typebot-builder-root`) to prevent Tailwind 4 collisions. |
| **Canvas** | `@xyflow/react` v12 | Custom `@dnd-kit` + SVG | **Incompatible Canvas Co-location** | Typebot builder runs its own canvas; does not touch WACRM’s `@xyflow/react` code. |

---

## 5. External Infrastructure Requirements

1. **PostgreSQL (Supabase):**
   - Direct connection string for Prisma migrations: `DATABASE_URL="postgresql://postgres:[PASSWORD]@[HOST]:5432/postgres"`
   - Connection pooler for runtime queries: `DATABASE_URL="postgresql://postgres.[REF]:[PASSWORD]@[HOST]:6543/postgres?pgbouncer=true&connection_limit=10"`
2. **Redis (Upstash / Self-Hosted):**
   - Required for viewer session cache if scaled beyond a single node; otherwise runs in-memory fallback.
3. **Storage (Supabase Storage / S3):**
   - Bucket `typebot-uploads` configured in Supabase Storage with public read and authenticated write access.

