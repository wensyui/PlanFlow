import { requireEnv } from './http'
import type { Env } from './types'

/** Pages variables are often copied from the Vite build environment. */
export function supabaseUrl(env: Env): string {
  return requireEnv(env.SUPABASE_URL || env.VITE_SUPABASE_URL, 'SUPABASE_URL').replace(/\/+$/, '')
}

export function supabaseAnonKey(env: Env): string {
  return requireEnv(
    env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY,
    'SUPABASE_ANON_KEY',
  )
}

export function supabaseServiceRoleKey(env: Env): string {
  return requireEnv(env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY')
}

export function configuredVapidPublicKey(env: Env): string {
  return (env.VAPID_PUBLIC_KEY || env.VITE_VAPID_PUBLIC_KEY || '').trim()
}
