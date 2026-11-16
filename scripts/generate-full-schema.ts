import * as fs from 'fs';
import * as path from 'path';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase', 'migrations');
const OUTPUT_FILE = path.resolve(process.cwd(), 'supabase', 'FULL_SCHEMA_PRODUCTION.sql');

function generateFullSchema(): void {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  console.log(`Found ${files.length} migration files in ${MIGRATIONS_DIR}`);

  const header = `-- ============================================================================
-- WACRM - CONSOLIDATED PRODUCTION FULL SCHEMA (PHASES 0 THROUGH 13)
-- Generated: ${new Date().toISOString()}
-- Target: Supabase Postgres (PostgreSQL 15+ / 16+)
--
-- This consolidated script includes all 69 project migrations in verified
-- sequential order. It contains all database schemas, tables, custom types,
-- multi-tenant Row-Level Security (RLS) policies, triggers, and hardened
-- SECURITY DEFINER RPC functions with locked search paths.
--
-- Deployment Options:
-- 1. Supabase Web Dashboard:
--    Open Supabase Dashboard -> SQL Editor -> New Query -> Paste & Run.
-- 2. Remote CLI Execution:
--    $env:SUPABASE_DB_PASSWORD="<db-password>"; npx supabase db push --remote
-- 3. Direct psql:
--    psql "<POSTGRES_CONNECTION_STRING>" -f supabase/FULL_SCHEMA_PRODUCTION.sql
-- ============================================================================

-- Ensure foundational PostgreSQL extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

`;

  let body = header;
  const versions: { version: string; name: string }[] = [];

  for (const file of files) {
    const filePath = path.join(MIGRATIONS_DIR, file);
    const content = fs.readFileSync(filePath, 'utf-8').trim();
    const versionMatch = file.match(/^(\d+)/);
    const version = versionMatch ? versionMatch[1] : file;

    versions.push({ version, name: file });

    body += `\n-- ============================================================================\n`;
    body += `-- MIGRATION: ${file}\n`;
    body += `-- ============================================================================\n\n`;
    body += content;
    body += `\n\n`;
  }

  // Add migration tracker registration for Supabase CLI compatibility
  body += `-- ============================================================================\n`;
  body += `-- SUPABASE MIGRATION TRACKING REGISTRATION\n`;
  body += `-- ============================================================================\n`;
  body += `CREATE SCHEMA IF NOT EXISTS supabase_migrations;\n`;
  body += `CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (\n`;
  body += `    version text PRIMARY KEY,\n`;
  body += `    statements text[],\n`;
  body += `    name text\n`;
  body += `);\n\n`;

  body += `INSERT INTO supabase_migrations.schema_migrations (version, name)\nVALUES\n`;
  const valueRows = versions
    .map((v) => `    ('${v.version}', '${v.name}')`)
    .join(',\n');
  body += valueRows;
  body += `\nON CONFLICT (version) DO NOTHING;\n\n`;
  body += `-- ============================================================================\n`;
  body += `-- END OF WACRM FULL SCHEMA\n`;
  body += `-- ============================================================================\n`;

  fs.writeFileSync(OUTPUT_FILE, body, 'utf-8');
  const stat = fs.statSync(OUTPUT_FILE);
  console.log(`Successfully generated ${OUTPUT_FILE} (${(stat.size / 1024).toFixed(1)} KB)`);
}

generateFullSchema();

