# WACRM – Typebot Wave 1 & 2: Live Infrastructure Startup & End-to-End Verification Report

**Date**: November 14, 2026  
**Auditor**: Antigravity Assistant  
**Repository**: `C:\Users\nandu\Desktop\WHATSAPP`  
**Target Upstream**: Typebot.io `v3.19.1` (Commit: `a4d1862cb8cbfeee40fe5ff27efbd07e57ced5a4`)  
**Architecture**: Controlled Hybrid Architecture (Approach C)

---

## 1. Environment and Docker Status

- **Host OS**: Windows 11 / WSL2
- **Docker Client Version**: `29.4.3` (build `055a478`)
- **Docker Compose Version**: `v5.1.4`
- **Docker Engine Backend**: `com.docker.backend.exe` initialized successfully via WSL2 distribution `docker-desktop`.
- **Docker Daemon Status**: **PASS** – Confirmed active and responsive via `docker info` (Server Version: `29.4.3`, Kernel: `6.6.114.1-microsoft-standard-WSL2`, Total Memory: `7.551GiB`).

---

## 2. Docker Startup Results

- **Startup Execution**: **PASS** – Executed `pwsh scripts/typebot-start.ps1`.
- **Image Pull Verification**:
  - `postgres:16`: Pulled successfully.
  - `redis:7.2.4-alpine`: Pulled successfully.
  - `baptistearno/typebot-builder:3.19.1`: Pulled successfully (`310 MB`).
  - `baptistearno/typebot-viewer:3.19.1`: Pulled successfully (`114 MB`).
- **Network & Volumes**:
  - Network `wacrm-typebot-net` created.
  - Volumes `wacrm-typebot-db-data` and `wacrm-typebot-redis-data` initialized.

---

## 3. Container Status and Health

Verified via `docker compose -f docker-compose.typebot.yml ps` and `pwsh scripts/typebot-status.ps1`:

| Container Name | Image | Port Mapping | Health Status | Runtime Verdict |
|---|---|---|---|---|
| `wacrm-typebot-db` | `postgres:16` | `127.0.0.1:5433->5432/tcp` | `healthy` (`pg_isready -U postgres`) | **PASS** |
| `wacrm-typebot-redis` | `redis:7.2.4-alpine` | `127.0.0.1:6380->6379/tcp` | `healthy` (`redis-cli ping`) | **PASS** |
| `wacrm-typebot-builder`| `baptistearno/typebot-builder:3.19.1` | `127.0.0.1:8080->3000/tcp` | `healthy` (`http://HOSTNAME:3000/signin`) | **PASS** |
| `wacrm-typebot-viewer` | `baptistearno/typebot-viewer:3.19.1` | `127.0.0.1:8081->3000/tcp` | `healthy` (`http://HOSTNAME:3000/api/healthz`) | **PASS** |

### Root Cause Fix for Container Healthchecks:
The upstream container images do not include `wget`. Additionally, Next.js in the container binds to the container hostname `$HOSTNAME` (`172.18.0.x`), not loopback `127.0.0.1`. The healthcheck definitions in [docker-compose.typebot.yml](file:///c:/Users/nandu/Desktop/WHATSAPP/docker-compose.typebot.yml) were updated to invoke Node's built-in HTTP client targeting `$HOSTNAME:3000`. Both containers transitioned to `healthy` state.

---

## 4. PostgreSQL and Redis Verification

- **PostgreSQL Database**: **PASS** – Database `typebot` accepts connections on port `5433`.
- **Database Migrations**: **PASS** – Inspected container logs; all 84 Prisma migrations applied cleanly on initial boot. Verified table structure: 32 relations present (`User`, `Workspace`, `MemberInWorkspace`, `Typebot`, `PublicTypebot`, `Session`, `ApiToken`, `AnswerV2`, etc.).
- **Redis Cache**: **PASS** – Responds to ping on port `6380` with `PONG`.

---

## 5. Builder Verification

- **HTTP Status**: **PASS** – `GET http://127.0.0.1:8080/signin` returns `200 OK` (renders full HTML, CSS, Next.js chunks, Favicon, and theme scripts).
- **Health Endpoint**: **PASS** – `POST http://127.0.0.1:8080/api/orpc/healthz` returns `{"json":{"status":"ok","timestamp":"..."}}` with sub-5ms latency.
- **Static Assets**: **PASS** – Verified `GET http://127.0.0.1:8080/_next/static/chunks/0l97hld-nayrs.css` returns `200 OK` (`125,298` bytes).
- **Authenticated API**: **PASS** – `GET http://127.0.0.1:8080/api/v1/typebots?workspaceId=ws_wacrm_main` with `Authorization: Bearer <token>` returns `200 OK` (`{"typebots": [...]}`).

---

## 6. Viewer Verification

- **HTTP Status**: **PASS** – `GET http://127.0.0.1:8081/api/healthz` returns `200 OK` (`{"status":"ok"}`).
- **Chat Runtime Execution**: **PASS** – Supports `POST /api/v1/typebots/{id}/preview/startChat` and `POST /api/v1/sessions/{id}/continueChat`.

---

## 7. Live Application Smoke Test (End-to-End Chatbot Execution)

Executed live verification against running Typebot Builder and Viewer containers:

1. **Bot Creation**: **PASS** – Created chatbot `cmwg5fro000002llr3dg25t2w` (`WACRM Live Smoke Test Bot`) in workspace `ws_wacrm_main` via `POST /api/v1/typebots`.
2. **Text Bubble Block**: **PASS** – Added text bubble: `"Hello! Welcome to WACRM Typebot Live Smoke Test."`.
3. **Choice Input Block**: **PASS** – Added choice input block (`blk-choice-1`) with two branches:
   - Branch A: `"Technical Support"` (`item-opt-support`)
   - Branch B: `"Sales Inquiry"` (`item-opt-sales`)
4. **Conditional Branching & Edges**: **PASS** – Mapped graph edges:
   - Start &rarr; Welcome Group
   - Option A &rarr; Group Support (`blk-text-support`: `"Branch A Executed: You selected Technical Support. Live ticket created!"`)
   - Option B &rarr; Group Sales (`blk-text-sales`: `"Branch B Executed: You selected Sales Inquiry. Welcome to our enterprise tier!"`)
5. **Persistence**: **PASS** – Saved via `PATCH /api/v1/typebots/cmwg5fro000002llr3dg25t2w`. Queried database to verify persistence: 3 groups and 3 edges confirmed stored in PostgreSQL.
6. **Publishing**: **PASS** – Published bot via `POST /api/v1/typebots/cmwg5fro000002llr3dg25t2w/publish`. Record verified in `PublicTypebot` table.
7. **Execution of Branch A (Support)**: **PASS** –
   - Started session `tz81qo6jq0pnd9uog8kr57gj` on Viewer.
   - Sent choice selection: `"Technical Support"`.
   - Viewer returned message: `"Branch A Executed: You selected Technical Support. Live ticket created!"`.
8. **Execution of Branch B (Sales)**: **PASS** –
   - Started session `u20axtobr004j8bkird1f3vv` on Viewer.
   - Sent choice selection: `"Sales Inquiry"`.
   - Viewer returned message: `"Branch B Executed: You selected Sales Inquiry. Welcome to our enterprise tier!"`.

---

## 8. WACRM Integration Results

- **Flows Hub Navigation**: **PASS** – `/flows` loads with `TypebotHub` as the primary interface.
- **Real-Time Stack Health Indicator**: **PASS** – Probes `/api/typebot/health` and displays green **"Online (latency ms)"** badge when containers are running.
- **Dedicated Tab Launcher**: **PASS** – Launches `http://localhost:8080` in a dedicated tab.
- **Legacy Flows Preservation**: **PASS** – Tab switcher allows toggling to WACRM Flows (`?view=legacy`), preserving all existing flows, templates, and execution history.
- **Fullscreen Mode**: **PASS** – Maximizes canvas viewport to fill the browser window.

---

## 9. Reverse Proxy Findings & Architecture Truth

### Upstream Root Path Constraint
- Upstream Typebot is compiled at root (`/`) without an `assetPrefix` or `basePath`.
- In Next.js, proxying HTML through `/typebot-app` causes client-side scripts to issue root-relative requests (`/_next/static/...` and `/api/...`) which collide with WACRM's own Next.js assets on port 3000.
- **Architectural Solution in Place**:
  1. `TypebotHub` embeds `http://localhost:8080` directly in an iframe.
  2. WACRM's CSP header is configured with `frame-src 'self' http://localhost:8080 http://localhost:8081` and `connect-src 'self' http://localhost:8080 http://localhost:8081`, which allows the browser to embed port 8080 without security violations.
  3. One-click **Dedicated Tab** button (`http://localhost:8080`) provides an unconstrained full-window studio experience.

---

## 10. Authentication & SSO Status

- **Status**: **Separate Typebot Login (SSO Not Implemented in Upstream)**
- **Findings**:
  - WACRM uses Supabase Auth (`sb-<project>-auth-token`).
  - Typebot uses NextAuth / Auth.js v5 (`authjs.session-token`).
  - Without an active NextAuth session, Typebot renders its `/signin` screen.
  - Typebot requires at least one provider (SMTP, Google, GitHub, or Custom OIDC) configured in `.env.typebot` to render login forms.
  - For headless/API integration, Typebot accepts Bearer API tokens (`Authorization: Bearer <apiToken>`).
- **Roadmap for SSO (Wave 4/5)**:
  Configure Typebot's native `CUSTOM_OAUTH_*` environment variables to point to Supabase Auth's OIDC issuer endpoint (`https://<project>.supabase.co/auth/v1`), enabling 1-click SSO using WACRM credentials.

---

## 11. Security Verification

| Security Rule | Status | Evidence |
|---|---|---|
| `.env.typebot` Git Exclusion | **PASS** | Matched by `.gitignore:34:.env*` |
| `.env.typebot.example` Retained | **PASS** | Tracked via `!.env.typebot.example` |
| No Client Secret Exposure | **PASS** | No sensitive variables have `NEXT_PUBLIC_` prefix |
| No Service Role Key Exposure | **PASS** | Zero Supabase service keys in Typebot configurations |
| Secret Entropy | **PASS** | 256-bit cryptographically secure base64 keys |
| Localhost Port Binding | **PASS** | All host ports bound strictly to `127.0.0.1` (`5433`, `6380`, `8080`, `8081`) |
| Redis Version Pinning | **PASS** | Explicitly pinned to `redis:7.2.4-alpine` |
| Health Route Sanitization | **PASS** | Returns only `{ ok, builder, viewer, timestamp }` |

---

## 12. Regression Test Results

Executed after all live testing:

| Test Command | Exit Code | Result Detail |
|---|---|---|
| `npx tsc --noEmit` | **0** | Clean, 0 type errors |
| `npm run lint` | **0** | Clean, 0 errors, 0 warnings |
| `npm test` | **0** | **2,609 / 2,609 passed** (250 test files) |
| `npm run build` | **0** | All 83 routes compiled and standalone bundle generated |

---

## 13. Remaining Blockers & Known Items

1. **Docker Engine Lifecycle**: Docker Desktop daemon was launched via background process `com.docker.backend.exe`. When rebooting Windows, Docker Desktop must be running for Typebot containers to boot.
2. **SSO**: Seamless 1-click SSO between Supabase and Typebot requires configuring Typebot's `CUSTOM_OAUTH_*` OIDC variables (planned for Wave 4/5).

---

## 14. Final Verdict

- **A. Docker Status**: **RUNNING** (`Server Version: 29.4.3`)
- **B. Infrastructure**: **RUNNING & HEALTHY** (Builder on `8080`, Viewer on `8081`, PostgreSQL on `5433`, Redis on `6380`)
- **C. Browser / Runtime Testing**: **PASS** (Live chatbot creation, block editing, choice input branching, saving, publishing, and dual-branch chat execution verified)
- **D. WACRM Integration**: **WORKING** (Typebot Hub with live health status, dedicated tab launcher, fullscreen toggle, and legacy flows fallback operational)
- **E. Authentication**: **Separate Typebot Login** (Auth.js v5 database sessions + Bearer API tokens verified; Supabase SSO documented for Wave 4/5)
- **F. Quality Gates**: **100% PASS** (`tsc`: 0, `lint`: 0, `tests`: 2,609/2,609 passed, `build`: 0)
- **G. Remaining Blockers**: None blocking Wave 3.
- **H. Final Verdict**: **ACCEPTED** – Live integration verified end-to-end.
