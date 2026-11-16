import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';

// Load environment variables defensively from .env.local if not already in process.env
const envPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim();
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

async function createAdmin() {
  const email = process.env.ADMIN_EMAIL || 'admin@wacrm.local';
  const password = process.env.ADMIN_PASSWORD;
  const fullName = process.env.ADMIN_FULL_NAME || 'Admin User';

  if (!password) {
    console.error('Error: ADMIN_PASSWORD environment variable must be provided.');
    process.exit(1);
  }

  console.log(`Creating user: ${email}...`);

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
    },
  });

  if (error) {
    console.error('Failed to create user:', error);
    process.exit(1);
  }

  console.log('User created successfully!');
  console.log(`User ID: ${data.user.id}`);
  console.log(`Email: ${data.user.email}`);

  // Check if profile and account were created by trigger
  const { data: profile, error: profError } = await supabase
    .from('profiles')
    .select('*, accounts(*)')
    .eq('user_id', data.user.id)
    .single();

  if (profError) {
    console.log('Profile query note:', profError.message);
  } else {
    console.log('Bootstrap completed:');
    console.log(`- Account ID: ${profile.account_id}`);
    console.log(`- Account Role: ${profile.account_role}`);
  }
}

createAdmin();
