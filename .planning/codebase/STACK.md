---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Technology Stack

**Analysis Date:** 2026-11-08

## Languages

**Primary:**
- TypeScript 5.8+ (`typescript: ^6` declared in `package.json`, target ES2022) - Used for all application code across `src/` (frontend, API routes, library code, server utilities).

**Secondary:**
- JavaScript (Node.js CJS/ESM) - Used for build configurations (`eslint.config.mjs`, `postcss.config.mjs`), migration scripts, and GSD tooling.
- SQL (PostgreSQL PL/pgSQL) - Used in Supabase database migrations (`supabase/migrations/*.sql`) for schema, RLS policies, triggers, and RPC functions.

## Runtime

**Environment:**
- Node.js >= 22.12.0 (`"engines": { "node": ">=22.12.0" }` in `package.json`)
- Local active version: Node.js v24.14.1

**Package Manager:**
- npm 10.9.9+ (`"packageManager": "npm@10.9.9"` in `package.json`)
- Lockfile: `package-lock.json` (npm v3 lockfile format present and tracked)

## Frameworks

**Core:**
- Next.js 16.3.8 (App Router architecture with React Server Components, server actions, Route Handlers, and Edge/Node.js middleware in `src/middleware.ts`)
- React 19.2.4 & React DOM 19.2.4

**UI & Visualization:**
- Tailwind CSS v4 (`tailwindcss: ^4`, `@tailwindcss/postcss: ^4`, `tailwind-merge: ^3.7.0`, `tw-animate-css`)
- Shadcn UI component primitives (`shadcn: ^4.21.4`, `@base-ui/react: ^1.9.0`, `class-variance-authority: ^0.7.1`, `clsx: ^2.1.1`)
- Lucide React 1.55.0 (Icon set)
- XYFlow React 12.12.0 (`@xyflow/react: ^12.12.0`) & Dagre graph layout (`@dagrejs/dagre: ^3.1.1`) for the Visual Flow/Automation Builder
- Recharts 3.10.1 (`recharts: ^3.10.1`) for dashboard reporting and analytics
- DND Kit (`@dnd-kit/core: ^6.3.1`, `@dnd-kit/sortable: ^10.0.0`) for pipeline Kanban drag-and-drop
- Sonner 2.0.8 (`sonner: ^2.0.8`) for toast notifications

**Internationalization:**
- Next-Intl 4.14.9 (`next-intl: ^4.14.9`) with translation catalogues in `messages/` (supporting `en`, `es`, `pt`, `ko`)

**Audio & Media:**
- Opus Recorder 8.0.5 (`opus-recorder: ^8.0.5`) for client-side voice recording and encoding

**Testing:**
- Vitest 5.0.5 (`vitest: ^5.0.5`) with Node test environment and TS path mapping

## Key Dependencies

**Critical:**
- `@supabase/ssr` (^0.12.7) & `@supabase/supabase-js` (^2.118.0) - Session management, authentication, RLS-enforced queries, real-time client, storage buckets.
- `crypto` (Node.js built-in) - AES-256-GCM authenticated encryption for WhatsApp tokens and AI provider API keys (`src/lib/whatsapp/encryption.ts`).
- `date-fns` (^4.4.0) - Date calculations and formatting throughout inbox and analytics.

**Infrastructure & Tooling:**
- Next.js Turbopack / Webpack build engine (`next.config.ts`)
- ESLint 9 (`eslint: ^9`, `eslint-config-next: 16.3.8`)
- Prettier 3.9.10 (`prettier: ^3.9.10`, `prettier-plugin-tailwindcss: ^0.8.1`)
- Docker & Docker Compose (`Dockerfile`, `docker-compose.yml`)

## Configuration

**Environment:**
- Configured via `.env.local` (template: `.env.local.example`)
- Required variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY` (64-char hex), `META_APP_SECRET`.
- Optional/Feature variables: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_LOCALE`, `ALLOWED_INVITE_HOSTS`, `AUTOMATION_CRON_SECRET`, `META_APP_ID`.

**Build Configuration:**
- `next.config.ts`: Configures output mode, headers, image domains, and external packages.
- `tsconfig.json`: Target ES2022, module NodeNext/bundler resolution, strict mode enabled, path aliases (`@/*` pointing to `./src/*`).

## Platform Requirements

**Development:**
- Cross-platform: Windows, macOS, Linux (Node.js >= 22)
- Supabase local instance or cloud project

**Production:**
- Node.js server container (Docker multi-stage build provided) or platform hosts (Vercel, Railway, Render, VPS)

---
*Stack analysis: 2026-11-08*
