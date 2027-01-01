import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://kkhflrimprtmfevelmef.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtraGZscmltcHJ0bWZldmVsbWVmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4OTQ0NDIsImV4cCI6MjExMzQ3MDQ0Mn0.M1n4AeJWSy0oL6HUxsfOHQW8cV1YtG4bGXjZToXF9o4';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || DEFAULT_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
