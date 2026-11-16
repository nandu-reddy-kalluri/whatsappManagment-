-- ============================================================
-- Migration: 074_universal_booking_engine.sql
-- Invariants:
-- 1. Tenant-Isolated: Scoped to accounts(id) with RLS.
-- 2. Concurrency-Safe: PostgreSQL range-based exclusion constraint
--    (btree_gist) preventing overlapping active bookings for the same resource.
-- 3. Atomic OPD Tokens: Dedicated daily counter with atomic upsert RPC.
-- 4. Cross-Tenant Enforced: Composite foreign keys (account_id, entity_id).
-- ============================================================

-- Step 1: Extensions
create extension if not exists btree_gist;

-- Step 2: Ensure contacts and accounts support composite referencing
alter table public.accounts 
  add column if not exists business_timezone text not null default 'Asia/Kolkata';

do $$
begin
  if not exists (
    select 1 from pg_constraint 
    where conname = 'contacts_account_id_id_unique'
  ) then
    alter table public.contacts add constraint contacts_account_id_id_unique unique (account_id, id);
  end if;
end $$;

-- Step 3: Multi-Branch Locations
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null,
  address text,
  phone text,
  timezone text not null default 'Asia/Kolkata',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id)
);

-- Step 4: Resources (Doctors, Stylists, Agents, Rooms)
create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  branch_id uuid,
  name text not null,
  role_title text,
  department text,
  avatar_url text,
  is_active boolean not null default true,
  daily_capacity integer default 40,
  weekly_schedule jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  foreign key (account_id, branch_id) references public.branches(account_id, id) on delete set null
);

-- Step 5: Services (OPD Consultations, Salon Treatments, Site Visits)
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  title text not null,
  description text,
  duration_minutes integer not null default 15,
  buffer_minutes integer not null default 5,
  price numeric(10, 2) not null default 0.00,
  category text,
  is_active boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id)
);

-- Step 6: Atomic OPD Token Counters
create table if not exists public.opd_daily_counters (
  account_id uuid not null,
  resource_id uuid not null,
  counter_date date not null,
  last_token_number integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account_id, resource_id, counter_date),
  foreign key (account_id, resource_id) references public.resources(account_id, id) on delete cascade
);

-- Step 7: Universal Bookings Table
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  contact_id uuid,
  resource_id uuid not null,
  service_id uuid,
  branch_id uuid,
  
  channel text not null check (channel in ('whatsapp', 'telegram', 'web', 'manual_reception')),
  booking_date date not null,
  start_time time not null,
  end_time time not null,
  
  -- Exact UTC interval for mathematical overlap prevention
  slot_interval tstzrange not null,
  
  token_number integer,
  status text not null default 'confirmed' check (
    status in ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show')
  ),
  
  customer_name text not null,
  customer_phone text not null,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  
  -- Enforce Tenant Integrity across all referenced entities
  foreign key (account_id, resource_id) references public.resources(account_id, id) on delete cascade,
  foreign key (account_id, service_id) references public.services(account_id, id) on delete set null,
  foreign key (account_id, branch_id) references public.branches(account_id, id) on delete set null,
  foreign key (account_id, contact_id) references public.contacts(account_id, id) on delete set null
);

-- Step 8: Exclusion Constraint: Zero Overlapping Slots for Active Bookings
alter table public.bookings 
  drop constraint if exists exclude_overlapping_active_slots;

alter table public.bookings 
  add constraint exclude_overlapping_active_slots 
  exclude using gist (
    account_id with =,
    resource_id with =,
    slot_interval with &&
  ) where (status not in ('cancelled', 'no_show'));

-- Indices
create index if not exists idx_bookings_calendar_lookup 
  on public.bookings (account_id, resource_id, booking_date);
create index if not exists idx_bookings_contact_history 
  on public.bookings (account_id, contact_id);
create index if not exists idx_bookings_status_metrics 
  on public.bookings (account_id, status);

-- Step 9: Stored Procedure for Atomic OPD Token Generation
create or replace function public.fn_get_next_opd_token(
  p_account_id uuid,
  p_resource_id uuid,
  p_date date
) returns integer
language plpgsql
security definer
as $$
declare
  v_next_token integer;
begin
  insert into public.opd_daily_counters (account_id, resource_id, counter_date, last_token_number, updated_at)
  values (p_account_id, p_resource_id, p_date, 1, now())
  on conflict (account_id, resource_id, counter_date)
  do update set 
    last_token_number = public.opd_daily_counters.last_token_number + 1,
    updated_at = now()
  returning last_token_number into v_next_token;
  
  return v_next_token;
end;
$$;

-- Step 10: Row Level Security Policies
alter table public.branches enable row level security;
alter table public.resources enable row level security;
alter table public.services enable row level security;
alter table public.bookings enable row level security;
alter table public.opd_daily_counters enable row level security;

-- Branches Policies
drop policy if exists "account_members_select_branches" on public.branches;
create policy "account_members_select_branches" on public.branches for select
  using (is_account_member(account_id, 'viewer'));

drop policy if exists "admins_manage_branches" on public.branches;
create policy "admins_manage_branches" on public.branches for all
  using (is_account_member(account_id, 'admin'))
  with check (is_account_member(account_id, 'admin'));

-- Resources Policies
drop policy if exists "account_members_select_resources" on public.resources;
create policy "account_members_select_resources" on public.resources for select
  using (is_account_member(account_id, 'viewer'));

drop policy if exists "admins_manage_resources" on public.resources;
create policy "admins_manage_resources" on public.resources for all
  using (is_account_member(account_id, 'admin'))
  with check (is_account_member(account_id, 'admin'));

-- Services Policies
drop policy if exists "account_members_select_services" on public.services;
create policy "account_members_select_services" on public.services for select
  using (is_account_member(account_id, 'viewer'));

drop policy if exists "admins_manage_services" on public.services;
create policy "admins_manage_services" on public.services for all
  using (is_account_member(account_id, 'admin'))
  with check (is_account_member(account_id, 'admin'));

-- Bookings Read Policy
drop policy if exists "authorized_members_select_bookings" on public.bookings;
create policy "authorized_members_select_bookings" on public.bookings for select
  using (is_account_member(account_id, 'viewer'));

-- Bookings Insert Policy
drop policy if exists "authorized_agents_insert_bookings" on public.bookings;
create policy "authorized_agents_insert_bookings" on public.bookings for insert
  with check (is_account_member(account_id, 'agent'));

-- Bookings Update Policy
drop policy if exists "authorized_agents_update_bookings" on public.bookings;
create policy "authorized_agents_update_bookings" on public.bookings for update
  using (is_account_member(account_id, 'agent'))
  with check (is_account_member(account_id, 'agent'));

-- Bookings Delete Policy
drop policy if exists "admins_delete_bookings" on public.bookings;
create policy "admins_delete_bookings" on public.bookings for delete
  using (is_account_member(account_id, 'admin'));

-- OPD Daily Counters Policies
drop policy if exists "authorized_members_select_opd_counters" on public.opd_daily_counters;
create policy "authorized_members_select_opd_counters" on public.opd_daily_counters for select
  using (is_account_member(account_id, 'viewer'));

drop policy if exists "authorized_agents_manage_opd_counters" on public.opd_daily_counters;
create policy "authorized_agents_manage_opd_counters" on public.opd_daily_counters for all
  using (is_account_member(account_id, 'agent'))
  with check (is_account_member(account_id, 'agent'));
