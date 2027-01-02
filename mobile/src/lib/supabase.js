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

export const WORKER_URL = process.env.EXPO_PUBLIC_WORKER_URL || '';
