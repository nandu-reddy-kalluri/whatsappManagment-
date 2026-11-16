import { execSync } from 'child_process'

interface TestResult {
  id: string
  title: string
  scenario: string
  roleTested: string
  tenant: string
  status: 'PASS' | 'FAIL'
  expected: string
  actual: string
  details?: string
}

const results: TestResult[] = []

function runPsql(sql: string): { stdout: string; stderr: string; exitCode: number } {
  try {
    // Format input query cleanly for docker exec
    const cmd = `docker exec -i wacrm-typebot-db psql -U postgres -d wacrm_rls_test -v ON_ERROR_STOP=1 -A -t`
    const stdout = execSync(cmd, {
      input: sql,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return { stdout: stdout.trim(), stderr: '', exitCode: 0 }
  } catch (err: unknown) {
    const error = err as {
      stdout?: Buffer | string
      stderr?: Buffer | string
      status?: number
      message?: string
    }
    return {
      stdout: (error.stdout || '').toString().trim(),
      stderr: (error.stderr || error.message || '').toString().trim(),
      exitCode: error.status || 1,
    }
  }
}

function runAsUser(userId: string, sql: string) {
  const wrapped = `
SET ROLE authenticated;
SET request.jwt.claim.sub = '${userId}';
${sql}
`
  return runPsql(wrapped)
}

const TENANT_A = 'a0000000-0000-0000-0000-00000000000a'
const TENANT_B = 'b0000000-0000-0000-0000-00000000000b'

const ADMIN_A = 'a1111111-1111-1111-1111-111111111111'
const AGENT_A = 'a2222222-2222-2222-2222-222222222222'
const VIEWER_A = 'a3333333-3333-3333-3333-333333333333'

const ADMIN_B = 'b1111111-1111-1111-1111-111111111111'

const OUTSIDER = 'e0000000-0000-0000-0000-000000000000'

const RESOURCE_A = 'a4444444-4444-4444-4444-444444444444'
const RESOURCE_B = 'b4444444-4444-4444-4444-444444444444'

const CONTACT_B = 'b6666666-6666-6666-6666-666666666666'

const BOOKING_A1 = 'a7777777-7777-7777-7777-777777777771'
const BOOKING_B1 = 'b7777777-7777-7777-7777-777777777771'

function resetDatabase() {
  execSync('Get-Content scripts/rls-seed.sql | docker exec -i wacrm-typebot-db psql -U postgres -d wacrm_rls_test', {
    shell: 'powershell.exe',
    stdio: 'ignore',
  })
}

async function runTestSuite() {
  console.log('======================================================================')
  console.log('REAL POSTGRESQL 16 ROW LEVEL SECURITY (RLS) MULTI-TENANT TEST SUITE')
  console.log('Database: wacrm_rls_test (Docker Container: wacrm-typebot-db)')
  console.log('======================================================================\n')

  resetDatabase()

  // -------------------------------------------------------------
  // TEST 1: Tenant A cannot read Tenant B bookings
  // -------------------------------------------------------------
  console.log('Running Test 1: Tenant A cannot read Tenant B bookings...')
  for (const [roleName, userId] of [['Admin A', ADMIN_A], ['Agent A', AGENT_A], ['Viewer A', VIEWER_A]]) {
    const res = runAsUser(userId, `SELECT count(*) FROM bookings WHERE id = '${BOOKING_B1}';`)
    const count = parseInt(res.stdout.split('\n').pop() || '-1', 10)
    const pass = count === 0
    results.push({
      id: `RLS-01-${roleName}`,
      title: 'Tenant Isolation - Booking Visibility',
      scenario: `${roleName} attempts to SELECT Tenant B Booking`,
      roleTested: roleName,
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows (invisible via RLS)',
      actual: `${count} rows returned`,
      details: res.stderr || res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 2: Tenant A cannot create bookings using Tenant B resources
  // -------------------------------------------------------------
  console.log('Running Test 2: Tenant A cannot create bookings using Tenant B resources...')
  // Scenario 2a: Agent A attempts to create booking with Tenant A account but Tenant B resource
  {
    const sql = `
INSERT INTO bookings (
  account_id, resource_id, channel, booking_date, start_time, end_time, slot_interval, customer_name, customer_phone
) VALUES (
  '${TENANT_A}',
  '${RESOURCE_B}',
  'whatsapp', '2026-11-21', '14:00:00', '14:30:00',
  tstzrange('2026-11-21 08:30:00+00', '2026-11-21 09:00:00+00', '[)'),
  'Cross-Tenant Attack', '+919999999999'
);`
    const res = runAsUser(AGENT_A, sql)
    const pass = res.exitCode !== 0 && res.stderr.includes('violates foreign key constraint')
    results.push({
      id: 'RLS-02-FK-Spoof',
      title: 'Cross-Tenant Resource Referencing Defense',
      scenario: 'Agent A tries to book Tenant B resource under Tenant A account',
      roleTested: 'Agent A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Rejected by composite foreign key (account_id, resource_id)',
      actual: pass ? 'SQLSTATE 23503: Foreign Key Violation' : `Exit code ${res.exitCode}: ${res.stderr}`,
      details: res.stderr,
    })
  }

  // Scenario 2b: Agent A attempts to insert directly into Tenant B account
  {
    const sql = `
INSERT INTO bookings (
  account_id, resource_id, channel, booking_date, start_time, end_time, slot_interval, customer_name, customer_phone
) VALUES (
  '${TENANT_B}',
  '${RESOURCE_B}',
  'whatsapp', '2026-11-21', '14:00:00', '14:30:00',
  tstzrange('2026-11-21 08:30:00+00', '2026-11-21 09:00:00+00', '[)'),
  'Account Spoofing Attack', '+919999999999'
);`
    const res = runAsUser(AGENT_A, sql)
    const pass = res.exitCode !== 0 && res.stderr.includes('violates row-level security policy')
    results.push({
      id: 'RLS-02-RLS-AccountSpoof',
      title: 'Tenant Account Spoofing Defense',
      scenario: 'Agent A tries to insert booking under Tenant B account ID directly',
      roleTested: 'Agent A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Rejected by RLS WITH CHECK policy (SQLSTATE 42501)',
      actual: pass ? 'SQLSTATE 42501: RLS Policy Violation' : `Exit code ${res.exitCode}: ${res.stderr}`,
      details: res.stderr,
    })
  }

  // -------------------------------------------------------------
  // TEST 3: Tenant A cannot access Tenant B contacts
  // -------------------------------------------------------------
  console.log('Running Test 3: Tenant A cannot access Tenant B contacts...')
  for (const [roleName, userId] of [['Admin A', ADMIN_A], ['Agent A', AGENT_A], ['Viewer A', VIEWER_A]]) {
    const res = runAsUser(userId, `SELECT count(*) FROM contacts WHERE id = '${CONTACT_B}';`)
    const count = parseInt(res.stdout.split('\n').pop() || '-1', 10)
    const pass = count === 0
    results.push({
      id: `RLS-03-${roleName}`,
      title: 'Tenant Isolation - Contacts Visibility',
      scenario: `${roleName} attempts to SELECT Tenant B Contact`,
      roleTested: roleName,
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows (invisible via RLS)',
      actual: `${count} rows returned`,
      details: res.stderr || res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 4: Tenant A cannot update or delete Tenant B bookings
  // -------------------------------------------------------------
  console.log('Running Test 4: Tenant A cannot update or delete Tenant B bookings...')
  // Update attempt by Admin A
  {
    const sql = `UPDATE bookings SET customer_name = 'HACKED' WHERE id = '${BOOKING_B1}';`
    const res = runAsUser(ADMIN_A, sql)
    const check = runAsUser(ADMIN_B, `SELECT customer_name FROM bookings WHERE id = '${BOOKING_B1}';`)
    const name = check.stdout.split('\n').pop() || ''
    const pass = name === 'Patient Bob Jones'
    results.push({
      id: 'RLS-04-Update-TenantB',
      title: 'Tenant Isolation - Cross-Tenant Update',
      scenario: 'Admin A attempts to UPDATE customer_name on Tenant B Booking',
      roleTested: 'Admin A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows modified, customer_name unchanged ("Patient Bob Jones")',
      actual: `Record remains: "${name}"`,
      details: res.stdout,
    })
  }

  // Delete attempt by Admin A
  {
    const sql = `DELETE FROM bookings WHERE id = '${BOOKING_B1}';`
    const res = runAsUser(ADMIN_A, sql)
    const check = runAsUser(ADMIN_B, `SELECT count(*) FROM bookings WHERE id = '${BOOKING_B1}';`)
    const count = parseInt(check.stdout.split('\n').pop() || '0', 10)
    const pass = count === 1
    results.push({
      id: 'RLS-04-Delete-TenantB',
      title: 'Tenant Isolation - Cross-Tenant Delete',
      scenario: 'Admin A attempts to DELETE Tenant B Booking',
      roleTested: 'Admin A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows deleted, Tenant B booking preserved',
      actual: `Record count in Tenant B: ${count}`,
      details: res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 5: Viewer cannot create or modify bookings
  // -------------------------------------------------------------
  console.log('Running Test 5: Viewer cannot create or modify bookings...')
  // Viewer insert
  {
    const sql = `
INSERT INTO bookings (
  account_id, resource_id, channel, booking_date, start_time, end_time, slot_interval, customer_name, customer_phone
) VALUES (
  '${TENANT_A}',
  '${RESOURCE_A}',
  'whatsapp', '2026-11-21', '16:00:00', '16:30:00',
  tstzrange('2026-11-21 10:30:00+00', '2026-11-21 11:00:00+00', '[)'),
  'Viewer Booking Attempt', '+919876543299'
);`
    const res = runAsUser(VIEWER_A, sql)
    const pass = res.exitCode !== 0 && res.stderr.includes('violates row-level security policy')
    results.push({
      id: 'RLS-05-Viewer-Insert',
      title: 'RBAC - Viewer Write Restriction',
      scenario: 'Viewer A attempts to INSERT booking in own tenant',
      roleTested: 'Viewer A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Rejected by RLS WITH CHECK policy (SQLSTATE 42501)',
      actual: pass ? 'SQLSTATE 42501: RLS Policy Violation' : `Exit code ${res.exitCode}: ${res.stderr}`,
      details: res.stderr,
    })
  }

  // Viewer update
  {
    const sql = `UPDATE bookings SET status = 'completed' WHERE id = '${BOOKING_A1}';`
    const res = runAsUser(VIEWER_A, sql)
    const check = runAsUser(ADMIN_A, `SELECT status FROM bookings WHERE id = '${BOOKING_A1}';`)
    const status = check.stdout.split('\n').pop() || ''
    const pass = status === 'confirmed'
    results.push({
      id: 'RLS-05-Viewer-Update',
      title: 'RBAC - Viewer Update Restriction',
      scenario: 'Viewer A attempts to UPDATE status of Booking A1',
      roleTested: 'Viewer A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows modified, status remains "confirmed"',
      actual: `Status remains: "${status}"`,
      details: res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 6: Agent cannot perform admin-only resource/service configuration
  // -------------------------------------------------------------
  console.log('Running Test 6: Agent cannot perform admin-only resource/service configuration...')
  // Agent insert resource
  {
    const sql = `
INSERT INTO resources (account_id, name, department, role_title)
VALUES ('${TENANT_A}', 'Dr. Rogue', 'Surgery', 'Surgeon');`
    const res = runAsUser(AGENT_A, sql)
    const pass = res.exitCode !== 0 && res.stderr.includes('violates row-level security policy')
    results.push({
      id: 'RLS-06-Agent-Create-Resource',
      title: 'RBAC - Agent Admin-Only Resource Restriction',
      scenario: 'Agent A attempts to INSERT new doctor in resources',
      roleTested: 'Agent A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Rejected by RLS WITH CHECK policy (SQLSTATE 42501)',
      actual: pass ? 'SQLSTATE 42501: RLS Policy Violation' : `Exit code ${res.exitCode}: ${res.stderr}`,
      details: res.stderr,
    })
  }

  // Agent delete booking (delete is admin-only in bookings)
  {
    const sql = `DELETE FROM bookings WHERE id = '${BOOKING_A1}';`
    const res = runAsUser(AGENT_A, sql)
    const check = runAsUser(ADMIN_A, `SELECT count(*) FROM bookings WHERE id = '${BOOKING_A1}';`)
    const count = parseInt(check.stdout.split('\n').pop() || '0', 10)
    const pass = count === 1
    results.push({
      id: 'RLS-06-Agent-Delete-Booking',
      title: 'RBAC - Agent Admin-Only Delete Restriction',
      scenario: 'Agent A attempts to DELETE booking A1',
      roleTested: 'Agent A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows deleted, requires admin role',
      actual: `Booking remains active (count: ${count})`,
      details: res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 7: Admin can perform permitted account operations
  // -------------------------------------------------------------
  console.log('Running Test 7: Admin can perform permitted account operations...')
  // Admin create resource
  {
    const sql = `
INSERT INTO resources (account_id, name, department, role_title)
VALUES ('${TENANT_A}', 'Dr. Authorized Doctor', 'Neurology', 'Neurologist')
RETURNING id;`
    const res = runAsUser(ADMIN_A, sql)
    const pass = res.exitCode === 0 && res.stdout.includes('-')
    results.push({
      id: 'RLS-07-Admin-Create-Resource',
      title: 'RBAC - Admin Permitted Resource Creation',
      scenario: 'Admin A creates new specialist in resources',
      roleTested: 'Admin A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Successfully creates doctor (Exit 0)',
      actual: pass ? 'SUCCESS: Resource created' : `Exit ${res.exitCode}: ${res.stderr}`,
      details: res.stdout,
    })
  }

  // Admin delete booking
  {
    const sql = `DELETE FROM bookings WHERE id = '${BOOKING_A1}';`
    const res = runAsUser(ADMIN_A, sql)
    const check = runAsUser(ADMIN_A, `SELECT count(*) FROM bookings WHERE id = '${BOOKING_A1}';`)
    const count = parseInt(check.stdout.split('\n').pop() || '-1', 10)
    const pass = res.exitCode === 0 && count === 0
    results.push({
      id: 'RLS-07-Admin-Delete-Booking',
      title: 'RBAC - Admin Permitted Booking Deletion',
      scenario: 'Admin A deletes Booking A1',
      roleTested: 'Admin A',
      tenant: 'Tenant A',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Successfully deletes booking (Exit 0, count: 0)',
      actual: pass ? 'SUCCESS: 1 row deleted' : `Exit ${res.exitCode}: ${res.stderr}`,
      details: res.stdout,
    })
  }

  // -------------------------------------------------------------
  // TEST 8: Unauthorized requests are denied at database and API levels
  // -------------------------------------------------------------
  console.log('Running Test 8: Unauthorized requests are denied...')
  // Outsider SELECT
  {
    const res = runAsUser(OUTSIDER, `SELECT count(*) FROM bookings;`)
    const count = parseInt(res.stdout.split('\n').pop() || '-1', 10)
    const pass = count === 0
    results.push({
      id: 'RLS-08-Outsider-Select',
      title: 'Unauthenticated/Outsider Denied (DB Level)',
      scenario: 'User with no account membership tries to SELECT bookings',
      roleTested: 'Unenrolled Outsider',
      tenant: 'None',
      status: pass ? 'PASS' : 'FAIL',
      expected: '0 rows returned',
      actual: `${count} rows returned`,
      details: res.stdout,
    })
  }

  // Outsider INSERT
  {
    const sql = `
INSERT INTO bookings (
  account_id, resource_id, channel, booking_date, start_time, end_time, slot_interval, customer_name, customer_phone
) VALUES (
  '${TENANT_A}',
  '${RESOURCE_A}',
  'whatsapp', '2026-11-21', '18:00:00', '18:30:00',
  tstzrange('2026-11-21 12:30:00+00', '2026-11-21 13:00:00+00', '[)'),
  'Outsider Injected Booking', '+919876543200'
);`
    const res = runAsUser(OUTSIDER, sql)
    const pass = res.exitCode !== 0 && res.stderr.includes('violates row-level security policy')
    results.push({
      id: 'RLS-08-Outsider-Insert',
      title: 'Unauthenticated/Outsider Denied Write (DB Level)',
      scenario: 'User with no account membership tries to INSERT booking',
      roleTested: 'Unenrolled Outsider',
      tenant: 'None',
      status: pass ? 'PASS' : 'FAIL',
      expected: 'Rejected by RLS WITH CHECK policy (SQLSTATE 42501)',
      actual: pass ? 'SQLSTATE 42501: RLS Policy Violation' : `Exit code ${res.exitCode}: ${res.stderr}`,
      details: res.stderr,
    })
  }

  console.log('\n======================================================================')
  console.log('RLS TEST RESULTS SUMMARY')
  console.log('======================================================================')
  let passedCount = 0
  for (const r of results) {
    if (r.status === 'PASS') passedCount++
    const icon = r.status === 'PASS' ? '[PASS]' : '[FAIL]'
    console.log(`${icon} ${r.id.padEnd(26)} | ${r.scenario}`)
    console.log(`       Expected: ${r.expected}`)
    console.log(`       Actual:   ${r.actual}\n`)
  }

  console.log(`Total Scenarios: ${results.length} | Passed: ${passedCount} | Failed: ${results.length - passedCount}`)
  
  if (passedCount !== results.length) {
    process.exit(1)
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal test error:', err)
  process.exit(1)
})
