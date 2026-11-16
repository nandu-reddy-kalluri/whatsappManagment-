import { createClient } from '@supabase/supabase-js'
import * as fs from 'fs'
import * as path from 'path'

// Load environment variables from .env.local
const envPath = path.resolve(process.cwd(), '.env.local')
const envContent = fs.readFileSync(envPath, 'utf8')
const env: Record<string, string> = {}
for (const line of envContent.split('\n')) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) continue
  const idx = trimmed.indexOf('=')
  if (idx > 0) {
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim()
  }
}

const supabaseUrl = env['NEXT_PUBLIC_SUPABASE_URL']
const serviceRoleKey = env['SUPABASE_SERVICE_ROLE_KEY']

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing required Supabase credentials in .env.local')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey)

async function inspectProduction() {
  console.log('====================================================')
  console.log('READ-ONLY PRODUCTION STATE VERIFICATION')
  console.log('Target Supabase Instance: heouczbjscsesubgezev')
  console.log('====================================================\n')

  // 1. Verify 5 booking-related tables exist & check row counts
  const tables = ['branches', 'resources', 'services', 'opd_daily_counters', 'bookings']
  console.log('--- 1. Booking Tables Existence & Counts ---')
  for (const table of tables) {
    const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true })
    if (error) {
      console.log(`[x] Table "${table}": NOT ACCESSIBLE (${error.message})`)
    } else {
      console.log(`[✓] Table "${table}": EXISTS (Row count: ${count})`)
    }
  }

  // 2. Verify 6 seeded doctors and 6 services & their associated account ID
  console.log('\n--- 2. Seeded Doctors (Resources) ---')
  const { data: resources, error: resErr } = await supabase
    .from('resources')
    .select('id, name, department, role_title, account_id, is_active')
    .order('name')
  if (resErr) {
    console.error('[x] Resources query error:', resErr.message)
  } else {
    console.log(`Found ${resources?.length || 0} resources:`)
    resources?.forEach((r) => {
      console.log(`  - ID: ${r.id} | Name: ${r.name} | Dept: ${r.department} | Role: ${r.role_title} | Account: ${r.account_id} | Active: ${r.is_active}`)
    })
  }

  console.log('\n--- 3. Seeded Services ---')
  const { data: services, error: srvErr } = await supabase
    .from('services')
    .select('id, title, duration_minutes, buffer_minutes, price, account_id, is_active')
    .order('title')
  if (srvErr) {
    console.error('[x] Services query error:', srvErr.message)
  } else {
    console.log(`Found ${services?.length || 0} services:`)
    services?.forEach((s) => {
      console.log(`  - ID: ${s.id} | Title: ${s.title} | Duration: ${s.duration_minutes}m (buffer: ${s.buffer_minutes}m) | Price: ${s.price} | Account: ${s.account_id}`)
    })
  }

  // 3. Verify Aarogya AI Agent and v3 snapshot configuration
  console.log('\n--- 4. Aarogya AI Agent & Snapshot Configuration ---')
  const { data: agent, error: agentErr } = await supabase
    .from('ai_agents')
    .select('id, name, current_version_id, account_id')
    .eq('id', '641d921d-a56e-4b80-a1dc-80a8e425eeb8')
    .single()
  if (agentErr) {
    console.error('[x] Aarogya Agent lookup error:', agentErr.message)
  } else {
    console.log(`[✓] Agent Found: "${agent.name}" (ID: ${agent.id})`)
    console.log(`    Account ID: ${agent.account_id}`)
    console.log(`    Current Version ID: ${agent.current_version_id}`)

    const { data: version, error: vErr } = await supabase
      .from('ai_agent_versions')
      .select('id, agent_id, version_number, tools_config, created_at')
      .eq('id', agent.current_version_id)
      .single()
    if (vErr) {
      console.error('[x] Version lookup error:', vErr.message)
    } else {
      console.log(`[✓] Active Version Snapshot: v${version.version_number} (ID: ${version.id})`)
      console.log(`    Tools Configured:`, JSON.stringify(version.tools_config, null, 2))
    }
  }

  // 4. Verify Exclusion Constraint & OPD Function existence
  console.log('\n--- 5. Function & Constraint Introspection ---')
  // We can query PostgREST OpenAPI / RPC definitions via direct fetch
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/?apikey=${serviceRoleKey}`)
    if (res.ok) {
      const openapi = await res.json()
      const paths = Object.keys(openapi.paths || {})
      const rpcPaths = paths.filter((p) => p.includes('rpc/'))
      console.log(`[✓] Registered PostgREST RPC paths:`, rpcPaths)
      const hasOpdRpc = rpcPaths.some((p) => p.includes('fn_get_next_opd_token'))
      console.log(`[✓] fn_get_next_opd_token exposed in schema:`, hasOpdRpc)
    }
  } catch (err: unknown) {
    console.log('[!] PostgREST schema fetch note:', err instanceof Error ? err.message : String(err))
  }
}

inspectProduction().catch(console.error)
