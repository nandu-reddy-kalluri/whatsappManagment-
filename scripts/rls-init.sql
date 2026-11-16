-- ============================================================
-- WACRM Multi-Tenant RLS Test Environment Initialization
-- Target: Isolated Local Database (wacrm_rls_test)
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Mock Supabase Auth Schema
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated')::text;
$$ LANGUAGE sql STABLE;

-- 2. WACRM Account & Membership Infrastructure
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_role_enum') THEN
    CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  business_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  full_name text,
  email text,
  account_role account_role_enum NOT NULL DEFAULT 'viewer',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

-- 3. Contacts Table with Tenant Scoping
CREATE TABLE IF NOT EXISTS public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  phone text NOT NULL,
  name text,
  email text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT contacts_account_id_id_unique UNIQUE (account_id, id)
);

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contacts_select ON public.contacts;
CREATE POLICY contacts_select ON public.contacts FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS contacts_insert ON public.contacts;
CREATE POLICY contacts_insert ON public.contacts FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS contacts_update ON public.contacts;
CREATE POLICY contacts_update ON public.contacts FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS contacts_delete ON public.contacts;
CREATE POLICY contacts_delete ON public.contacts FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- 4. Booking Engine Schema (from 074_universal_booking_engine.sql)
CREATE TABLE IF NOT EXISTS public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text,
  phone text,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id)
);

CREATE TABLE IF NOT EXISTS public.resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  branch_id uuid,
  name text NOT NULL,
  role_title text,
  department text,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  daily_capacity integer DEFAULT 40,
  weekly_schedule jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  FOREIGN KEY (account_id, branch_id) REFERENCES public.branches(account_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  duration_minutes integer NOT NULL DEFAULT 15,
  buffer_minutes integer NOT NULL DEFAULT 5,
  price numeric(10, 2) NOT NULL DEFAULT 0.00,
  category text,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id)
);

CREATE TABLE IF NOT EXISTS public.opd_daily_counters (
  account_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  counter_date date NOT NULL,
  last_token_number integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, resource_id, counter_date),
  FOREIGN KEY (account_id, resource_id) REFERENCES public.resources(account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid,
  resource_id uuid NOT NULL,
  service_id uuid,
  branch_id uuid,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'telegram', 'web', 'manual_reception')),
  booking_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  slot_interval tstzrange NOT NULL,
  token_number integer,
  status text NOT NULL DEFAULT 'confirmed' CHECK (
    status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show')
  ),
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  notes text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, resource_id) REFERENCES public.resources(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, service_id) REFERENCES public.services(account_id, id) ON DELETE SET NULL,
  FOREIGN KEY (account_id, branch_id) REFERENCES public.branches(account_id, id) ON DELETE SET NULL,
  FOREIGN KEY (account_id, contact_id) REFERENCES public.contacts(account_id, id) ON DELETE SET NULL
);

-- Exclusion Constraint for Overlap Prevention
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS exclude_overlapping_active_slots;
ALTER TABLE public.bookings ADD CONSTRAINT exclude_overlapping_active_slots 
  EXCLUDE USING gist (
    account_id WITH =,
    resource_id WITH =,
    slot_interval WITH &&
  ) WHERE (status NOT IN ('cancelled', 'no_show'));

-- Stored Procedure for OPD Tokens
CREATE OR REPLACE FUNCTION public.fn_get_next_opd_token(
  p_account_id uuid,
  p_resource_id uuid,
  p_date date
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_next_token integer;
BEGIN
  INSERT INTO public.opd_daily_counters (account_id, resource_id, counter_date, last_token_number, updated_at)
  VALUES (p_account_id, p_resource_id, p_date, 1, now())
  ON CONFLICT (account_id, resource_id, counter_date)
  DO UPDATE SET 
    last_token_number = public.opd_daily_counters.last_token_number + 1,
    updated_at = now()
  RETURNING last_token_number INTO v_next_token;
  
  RETURN v_next_token;
END;
$$;

-- 5. Row Level Security Activation
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opd_daily_counters ENABLE ROW LEVEL SECURITY;

-- Branches Policies
DROP POLICY IF EXISTS "account_members_select_branches" ON public.branches;
CREATE POLICY "account_members_select_branches" ON public.branches FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "admins_manage_branches" ON public.branches;
CREATE POLICY "admins_manage_branches" ON public.branches FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Resources Policies
DROP POLICY IF EXISTS "account_members_select_resources" ON public.resources;
CREATE POLICY "account_members_select_resources" ON public.resources FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "admins_manage_resources" ON public.resources;
CREATE POLICY "admins_manage_resources" ON public.resources FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Services Policies
DROP POLICY IF EXISTS "account_members_select_services" ON public.services;
CREATE POLICY "account_members_select_services" ON public.services FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "admins_manage_services" ON public.services;
CREATE POLICY "admins_manage_services" ON public.services FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Bookings Policies
DROP POLICY IF EXISTS "authorized_members_select_bookings" ON public.bookings;
CREATE POLICY "authorized_members_select_bookings" ON public.bookings FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "authorized_agents_insert_bookings" ON public.bookings;
CREATE POLICY "authorized_agents_insert_bookings" ON public.bookings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "authorized_agents_update_bookings" ON public.bookings;
CREATE POLICY "authorized_agents_update_bookings" ON public.bookings FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "admins_delete_bookings" ON public.bookings;
CREATE POLICY "admins_delete_bookings" ON public.bookings FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- OPD Counters Policies
DROP POLICY IF EXISTS "authorized_members_select_opd_counters" ON public.opd_daily_counters;
CREATE POLICY "authorized_members_select_opd_counters" ON public.opd_daily_counters FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "authorized_agents_manage_opd_counters" ON public.opd_daily_counters;
CREATE POLICY "authorized_agents_manage_opd_counters" ON public.opd_daily_counters FOR ALL
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

-- 6. Authenticated Role Permissions
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;
