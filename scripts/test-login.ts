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
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const email = process.env.ADMIN_EMAIL || 'admin@wacrm.local';
const password = process.env.ADMIN_PASSWORD;

if (!supabaseUrl || !anonKey || !password) {
  console.error('Error: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and ADMIN_PASSWORD must be configured.');
  process.exit(1);
}

const client = createClient(supabaseUrl, anonKey);

async function testSignIn() {
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    console.error('Sign-in failed:', error.message);
    process.exit(1);
  }

  console.log('Sign-in successful!');
  console.log(`Authenticated as: ${data.user?.email}`);
  console.log(`Access Token: ${data.session?.access_token ? 'Received valid JWT' : 'Missing token'}`);
}

testSignIn();
