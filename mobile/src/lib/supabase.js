import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// A build with no Supabase env is a build with no backend: sign-in fails and
// every screen is empty. `createClient` used to be called with the raw values,
// and it throws on a missing URL — so a misconfigured release crashed on launch
// instead of saying what was wrong. The placeholders keep the app running and
// `backendConfigured` lets the UI explain the situation.
export const backendConfigured = !!url && !!key;

if (!backendConfigured) {
  console.warn('[sqawk] Supabase env missing — running in local-only mode');
}

// A rejected key, an unapplied migration and a dead network all arrive as a
// string nobody wants to read, and all three used to look identical: an empty
// feed. Name the cause instead.
export function explainError(error, table) {
  const raw = String(error?.message || error?.error_description || error || '').trim();
  const lower = raw.toLowerCase();
  const where = table ? ` (${table})` : '';

  if (lower.includes('invalid api key') || lower.includes('unregistered api key')
      || lower.includes('no api key found')) {
    return 'The server rejected this build\'s API key. Install a build made after the key was '
      + 'replaced — the backend itself is fine.';
  }
  if (lower.includes('secret api key required')) {
    return 'This build is using a key the server only accepts for public reads.';
  }
  if (lower.includes('could not find the table') || lower.includes('does not exist')
      || error?.code === 'PGRST205') {
    return `The database is missing${where || ' a table'} — the migrations have not been applied `
      + 'to this project yet.';
  }
  if (lower.includes('jwt expired') || lower.includes('token has expired')) {
    return 'Your session expired. Sign out and sign back in.';
  }
  if (lower.includes('permission denied') || lower.includes('row-level security')) {
    return `This account is not allowed to read${where || ' that'}.`;
  }
  if (lower.includes('network request failed') || lower.includes('failed to fetch')
      || lower.includes('timed out')) {
    return 'Cannot reach the server. Check your connection and pull to retry.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Confirm your email first — tap the link we sent you, then sign in.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'That email and password do not match an account.';
  }
  if (lower.includes('user already registered')) {
    return 'That email already has an account. Sign in instead.';
  }
  if (lower.includes('email rate limit') || error?.error_code === 'over_email_send_rate_limit') {
    return 'The server has sent too many emails in the last hour. Try again shortly.';
  }
  if (lower.includes('email address') && lower.includes('invalid')) {
    return 'That email address was rejected. Check it for a typo.';
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return 'Use at least 6 characters for the password.';
  }
  if (lower.includes('for security purposes') || lower.includes('only request this after')) {
    return 'Too many attempts just now. Wait a few seconds and try again.';
  }
  if (lower.includes('signup is disabled') || lower.includes('signups not allowed')) {
    return 'New sign-ups are closed on this server.';
  }
  return raw || 'Something went wrong loading this screen.';
}

export const supabase = createClient(
  url || 'https://unconfigured.supabase.co',
  key || 'unconfigured-anon-key',
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);
