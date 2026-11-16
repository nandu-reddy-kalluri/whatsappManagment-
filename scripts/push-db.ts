import { execSync } from 'child_process';

const password = process.env.SUPABASE_DB_PASSWORD;

if (!password) {
  console.error('\n[!] Error: SUPABASE_DB_PASSWORD environment variable is required.');
  console.error('Usage:');
  console.error('  $env:SUPABASE_DB_PASSWORD="your-db-password"; npm run db:push (Windows PowerShell)');
  console.error('  SUPABASE_DB_PASSWORD="your-db-password" npm run db:push (Linux/macOS)\n');
  process.exit(1);
}

const encoded = encodeURIComponent(password);
const poolerUrl = `postgresql://postgres.heouczbjscsesubgezev:${encoded}@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres`;

console.log('Connecting to remote Supabase database pooler...');
try {
  execSync(`npx supabase db push --yes --remote "${poolerUrl}"`, {
    stdio: 'inherit',
  });
  console.log('\n[✓] Remote database migration push completed successfully.');
} catch (error) {
  console.error('\n[x] Migration push failed:', error);
  process.exit(1);
}

