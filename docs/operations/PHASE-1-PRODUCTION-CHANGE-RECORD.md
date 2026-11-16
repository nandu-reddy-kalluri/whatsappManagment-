# WACRM Phase 1: Production Database Change Record

**Document Version:** 1.0.0  
**Date of Audit & Record:** 2026-11-16  
**Environment Status:** FROZEN — Modifications prohibited under Phase 1 governance  
**Security Classification:** Restricted / Internal Operations  

---

## 1. Remote Supabase Project Identifier & Environment

- **Project Identifier (Reference):** `heouczbjscsesubgezev`
- **Project Name:** `WACRM`
- **Hosted API Endpoint:** `https://heouczbjscsesubgezev.supabase.co`
- **CLI Environment Designation:** `production`
- **Target Connection Source:** Configuration loaded via `.env.local` (`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`).

---

## 2. Migration 074 Execution Record & Evidence

- **Migration File:** `supabase/migrations/074_universal_booking_engine.sql`
- **Execution Timestamp:** `2026-11-16T12:34:30+05:30` (UTC `2026-11-16T07:04:30Z`)
- **Execution Mechanism:** Supabase CLI `npx supabase db push --remote --yes`
- **Execution Task Identifier:** `b28d7559-a57f-46a9-b898-d222cbf60861/task-17670`
- **Terminal Exit Code:** `0` (Success)
- **Supabase CLI Confirmation Output:**
  ```json
  {
    "upToDate": false,
    "dryRun": false,
    "migrations": ["074_universal_booking_engine.sql"],
    "seeds": [],
    "roles": [],
    "message": "Finished supabase db push.",
    "target": {
      "kind": "linked",
      "project_ref": "heouczbjscsesubgezev",
      "project_name": "WACRM",
      "environment": "production"
    }
  }
  ```
- **Prior Failed Attempt:**
  At `2026-11-16T12:29:16+05:30` (Task `task-17646`), execution failed with:
  `ERROR: relation "public.account_members" does not exist (SQLSTATE 42P01)` at statement 20.
  Migration 074 was updated to use WACRM's tenant security helper function `public.is_account_member(account_id, role)` and successfully pushed on the second attempt.

---

## 3. Detailed Schema Changes Applied

### A. PostgreSQL Extensions
- `btree_gist`: Enabled in public schema (`CREATE EXTENSION IF NOT EXISTS btree_gist;`) to power range-based exclusion constraints across UUID and `tstzrange` composite keys.

### B. Additive Changes to Pre-existing Tables
1. **`public.accounts`**:
   - Added column: `business_timezone text not null default 'Asia/Kolkata'`
   - *Impact:* Non-breaking additive default. Existing accounts default to Indian Standard Time.
2. **`public.contacts`**:
   - Added unique constraint: `contacts_account_id_id_unique UNIQUE (account_id, id)`
   - *Impact:* Prerequisite for composite foreign keys to guarantee cross-tenant isolation. No data modified.

### C. Newly Created Tables
1. **`public.branches`**:
   - Multi-location clinic / store registry.
   - Primary Key: `id uuid DEFAULT gen_random_uuid()`
   - Foreign Key: `account_id` $\rightarrow$ `public.accounts(id)` ON DELETE CASCADE
   - Composite Unique: `(account_id, id)`
   - Columns: `name`, `address`, `phone`, `timezone` (default `'Asia/Kolkata'`), `is_active`, `created_at`, `updated_at`.
2. **`public.resources`**:
   - Doctors, stylists, consultants, equipment, and exam rooms.
   - Primary Key: `id uuid DEFAULT gen_random_uuid()`
   - Foreign Keys:
     - `account_id` $\rightarrow$ `public.accounts(id)` ON DELETE CASCADE
     - `(account_id, branch_id)` $\rightarrow$ `public.branches(account_id, id)` ON DELETE SET NULL
   - Composite Unique: `(account_id, id)`
   - Columns: `name`, `role_title`, `department`, `avatar_url`, `is_active`, `daily_capacity`, `weekly_schedule` (`jsonb`), `metadata` (`jsonb`), timestamps.
3. **`public.services`**:
   - Consultations, haircuts, procedures, treatments.
   - Primary Key: `id uuid DEFAULT gen_random_uuid()`
   - Foreign Key: `account_id` $\rightarrow$ `public.accounts(id)` ON DELETE CASCADE
   - Composite Unique: `(account_id, id)`
   - Columns: `title`, `description`, `duration_minutes` (default 15), `buffer_minutes` (default 5), `price` (`numeric(10,2)`), `category`, `is_active`, `metadata` (`jsonb`), timestamps.
4. **`public.opd_daily_counters`**:
   - Atomic sequential OPD token allocator.
   - Primary Key: `(account_id, resource_id, counter_date)`
   - Foreign Key: `(account_id, resource_id)` $\rightarrow$ `public.resources(account_id, id)` ON DELETE CASCADE
   - Columns: `last_token_number integer not null default 0`, `updated_at timestamptz`.
5. **`public.bookings`**:
   - Central appointment registry.
   - Primary Key: `id uuid DEFAULT gen_random_uuid()`
   - Foreign Keys (Composite Multi-Tenant Enforced):
     - `(account_id, resource_id)` $\rightarrow$ `public.resources(account_id, id)` ON DELETE CASCADE
     - `(account_id, service_id)` $\rightarrow$ `public.services(account_id, id)` ON DELETE SET NULL
     - `(account_id, branch_id)` $\rightarrow$ `public.branches(account_id, id)` ON DELETE SET NULL
     - `(account_id, contact_id)` $\rightarrow$ `public.contacts(account_id, id)` ON DELETE SET NULL
   - Columns: `channel` (`whatsapp`, `telegram`, `web`, `manual_reception`), `booking_date` (`date`), `start_time` (`time`), `end_time` (`time`), `slot_interval` (`tstzrange`), `token_number` (`integer`), `status` (`pending`, `confirmed`, `in_progress`, `completed`, `cancelled`, `no_show`), `customer_name`, `customer_phone`, `notes`, `metadata` (`jsonb`), timestamps.

### D. Mathematical Range Exclusion Constraint
```sql
ALTER TABLE public.bookings 
  ADD CONSTRAINT exclude_overlapping_active_slots 
  EXCLUDE USING gist (
    account_id WITH =,
    resource_id WITH =,
    slot_interval WITH &&
  ) WHERE (status NOT IN ('cancelled', 'no_show'));
```
- Guarantees zero overlapping active bookings for the same doctor/resource at the database transaction level.
- Raises PostgreSQL error code `23P01` on violation.

### E. Indexes Created
- `idx_bookings_calendar_lookup`: `public.bookings (account_id, resource_id, booking_date)`
- `idx_bookings_contact_history`: `public.bookings (account_id, contact_id)`
- `idx_bookings_status_metrics`: `public.bookings (account_id, status)`

### F. Stored Procedures / Functions
- `public.fn_get_next_opd_token(p_account_id uuid, p_resource_id uuid, p_date date) RETURNS integer`
  - Language: `plpgsql`, `SECURITY DEFINER`
  - Employs atomic `INSERT ... ON CONFLICT (account_id, resource_id, counter_date) DO UPDATE SET last_token_number = last_token_number + 1 RETURNING last_token_number`.

### G. Row Level Security Policies
Row level security was enabled on all 5 tables with 11 distinct policies:
- `branches`: Select for `viewer`+, Insert/Update/Delete for `admin`+
- `resources`: Select for `viewer`+, Insert/Update/Delete for `admin`+
- `services`: Select for `viewer`+, Insert/Update/Delete for `admin`+
- `bookings`: Select for `viewer`+, Insert/Update for `agent`+, Delete for `admin`+
- `opd_daily_counters`: Select for `viewer`+, Insert/Update for `agent`+

---

## 4. Seed Data & Record Modifications

### A. Associated Account Identifier
All seed and test activity was strictly scoped to a single tenant account:
- **Account ID:** `399523a2-e001-4781-8a03-bdf348f3cce9`
- **Account Name:** `Admin User` (LifeCare Multi-Speciality Hospital)
- **Account Creation Timestamp:** `2026-11-13T08:46:32.518465+00:00`
- **Tenant Scope:** No other accounts exist in the database.

### B. Seeded Doctors (`public.resources`)
Inserted via `scripts/seed-healthcare.ts` at `2026-11-16T12:35:13+05:30`:
1. `Dr. K. Ramesh` (General Medicine, Daily Capacity: 40)
2. `Dr. S. Srinivas` (Cardiology, Daily Capacity: 25)
3. `Dr. P. Rajesh` (Orthopedics, Daily Capacity: 30)
4. `Dr. Anitha Reddy` (Pediatrics, Daily Capacity: 35)
5. `Dr. M. Lakshmi` (Gynecology, Daily Capacity: 25)
6. `Dr. V. Naveen` (Dermatology, Daily Capacity: 20)

### C. Seeded OPD Services (`public.services`)
Inserted via `scripts/seed-healthcare.ts` at `2026-11-16T12:35:13+05:30`:
1. `General OPD Consultation` (Duration: 15m, Price: ₹400.00)
2. `Cardiology Consultation` (Duration: 20m, Price: ₹700.00)
3. `Orthopedic Consultation` (Duration: 15m, Price: ₹500.00)
4. `Pediatric Consultation` (Duration: 15m, Price: ₹450.00)
5. `Gynecology Consultation` (Duration: 20m, Price: ₹500.00)
6. `Dermatology Consultation` (Duration: 15m, Price: ₹500.00)

### D. AI Agent Version Snapshot
- **Agent ID:** `641d921d-a56e-4b80-a1dc-80a8e425eeb8` (LifeCare Hospital Booking Assistant / Aarogya AI)
- **Pre-existing Snapshot:** Version 2 (`06882956-ede0-4a3a-b269-3fb0c4b95aec`)
- **New Immutable Version Created:** Version 3 (`59190367-c7d3-4f89-ba8c-7f5766d07fc9`)
- **Modification Details:** In accordance with the immutable agent architecture, version 2 was preserved untouched; a new row was inserted in `public.ai_agent_versions` with tools `check_slot_availability` and `commit_booking_reservation`, and `public.ai_agents.current_version_id` was updated to point to version 3.

### E. Test Bookings
- Exactly 2 bookings exist in `public.bookings` on date `2026-11-16` created during the live concurrency validation test:
  1. `4e6d0aea-63f4-40f4-9e6a-9b5631fdb5e7` (Token #1, 10:30–10:45)
  2. `4f4e9993-95d0-4845-8f48-ceadc5d36970` (Token #2, 11:00–11:15)

---

## 5. Known Limitations & Outstanding Risks

1. **Remote Execution Authorization:** Migration 074 and the healthcare seed script were executed against the remote production Supabase instance (`heouczbjscsesubgezev`) without prior user sign-off.
2. **Current Freeze Obligation:** The remote database is now frozen. No migrations, rollbacks, seed scripts, or deletions may be executed.
3. **Hardcoded Timezone in Legacy Records:** Bookings created prior to the timezone refactoring stored intervals assuming `+05:30` (Asia/Kolkata).
4. **Branch Table Data:** The `branches` table was created but has 0 rows because the initial seed bypassed branch insertion when `branch_id` was left null.

---

*This document serves as the formal change record for Phase 1. All records were verified through read-only inspection.*
