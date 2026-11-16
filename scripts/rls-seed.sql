-- ============================================================
-- WACRM Multi-Tenant RLS Test Seed Script
-- Isolated Local Database: wacrm_rls_test
-- ============================================================

-- Clean existing test records
TRUNCATE TABLE public.bookings CASCADE;
TRUNCATE TABLE public.opd_daily_counters CASCADE;
TRUNCATE TABLE public.services CASCADE;
TRUNCATE TABLE public.resources CASCADE;
TRUNCATE TABLE public.branches CASCADE;
TRUNCATE TABLE public.contacts CASCADE;
TRUNCATE TABLE public.profiles CASCADE;
TRUNCATE TABLE public.accounts CASCADE;
TRUNCATE TABLE auth.users CASCADE;

-- 1. Create Auth Users
INSERT INTO auth.users (id, email) VALUES
  ('a1111111-1111-1111-1111-111111111111', 'admin.a@lifecare.test'),
  ('a2222222-2222-2222-2222-222222222222', 'agent.a@lifecare.test'),
  ('a3333333-3333-3333-3333-333333333333', 'viewer.a@lifecare.test'),
  ('b1111111-1111-1111-1111-111111111111', 'admin.b@metro.test'),
  ('b2222222-2222-2222-2222-222222222222', 'agent.b@metro.test'),
  ('b3333333-3333-3333-3333-333333333333', 'viewer.b@metro.test'),
  ('e0000000-0000-0000-0000-000000000000', 'outsider@attacker.test');

-- 2. Create Accounts (Tenant A and Tenant B)
INSERT INTO public.accounts (id, name, business_timezone) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'LifeCare Hospital (Tenant A)', 'Asia/Kolkata'),
  ('b0000000-0000-0000-0000-00000000000b', 'Metro Clinic (Tenant B)', 'America/New_York');

-- 3. Create Profiles (Linking Users to Accounts & Roles)
INSERT INTO public.profiles (id, user_id, account_id, full_name, email, account_role) VALUES
  (gen_random_uuid(), 'a1111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-00000000000a', 'Admin User A', 'admin.a@lifecare.test', 'admin'),
  (gen_random_uuid(), 'a2222222-2222-2222-2222-222222222222', 'a0000000-0000-0000-0000-00000000000a', 'Agent User A', 'agent.a@lifecare.test', 'agent'),
  (gen_random_uuid(), 'a3333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-00000000000a', 'Viewer User A', 'viewer.a@lifecare.test', 'viewer'),
  
  (gen_random_uuid(), 'b1111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-00000000000b', 'Admin User B', 'admin.b@metro.test', 'admin'),
  (gen_random_uuid(), 'b2222222-2222-2222-2222-222222222222', 'b0000000-0000-0000-0000-00000000000b', 'Agent User B', 'agent.b@metro.test', 'agent'),
  (gen_random_uuid(), 'b3333333-3333-3333-3333-333333333333', 'b0000000-0000-0000-0000-00000000000b', 'Viewer User B', 'viewer.b@metro.test', 'viewer');

-- 4. Create Resources for Tenant A and Tenant B
INSERT INTO public.resources (id, account_id, name, department, role_title, is_active) VALUES
  ('a4444444-4444-4444-4444-444444444444', 'a0000000-0000-0000-0000-00000000000a', 'Dr. Alice Sharma', 'Cardiology', 'Senior Cardiologist', true),
  ('b4444444-4444-4444-4444-444444444444', 'b0000000-0000-0000-0000-00000000000b', 'Dr. Bob Miller', 'Dermatology', 'Dermatologist', true);

-- 5. Create Services for Tenant A and Tenant B
INSERT INTO public.services (id, account_id, title, duration_minutes, buffer_minutes, price, is_active) VALUES
  ('a5555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-00000000000a', 'Cardiology Consultation', 30, 5, 500.00, true),
  ('b5555555-5555-5555-5555-555555555555', 'b0000000-0000-0000-0000-00000000000b', 'Skin Checkup', 20, 5, 100.00, true);

-- 6. Create Contacts for Tenant A and Tenant B
INSERT INTO public.contacts (id, account_id, name, phone, email) VALUES
  ('a6666666-6666-6666-6666-666666666666', 'a0000000-0000-0000-0000-00000000000a', 'Patient Alice Smith', '+919876543201', 'alice@customer.test'),
  ('b6666666-6666-6666-6666-666666666666', 'b0000000-0000-0000-0000-00000000000b', 'Patient Bob Jones', '+12125550199', 'bob@customer.test');

-- 7. Create Existing Initial Bookings for Tenant A and Tenant B
INSERT INTO public.bookings (
  id, account_id, resource_id, service_id, contact_id,
  channel, booking_date, start_time, end_time, slot_interval,
  token_number, status, customer_name, customer_phone
) VALUES
  (
    'a7777777-7777-7777-7777-777777777771',
    'a0000000-0000-0000-0000-00000000000a',
    'a4444444-4444-4444-4444-444444444444',
    'a5555555-5555-5555-5555-555555555555',
    'a6666666-6666-6666-6666-666666666666',
    'whatsapp',
    '2026-11-20',
    '10:00:00',
    '10:30:00',
    tstzrange('2026-11-20 04:30:00+00', '2026-11-20 05:00:00+00', '[)'),
    1,
    'confirmed',
    'Patient Alice Smith',
    '+919876543201'
  ),
  (
    'b7777777-7777-7777-7777-777777777771',
    'b0000000-0000-0000-0000-00000000000b',
    'b4444444-4444-4444-4444-444444444444',
    'b5555555-5555-5555-5555-555555555555',
    'b6666666-6666-6666-6666-666666666666',
    'web',
    '2026-11-20',
    '10:00:00',
    '10:20:00',
    tstzrange('2026-11-20 15:00:00+00', '2026-11-20 15:20:00+00', '[)'),
    1,
    'confirmed',
    'Patient Bob Jones',
    '+12125550199'
  );
