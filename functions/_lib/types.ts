export interface Env {
  ANDROID_REMINDER_SECRET?: string
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  SUPABASE_ANON_KEY?: string
  VITE_SUPABASE_PUBLISHABLE_KEY?: string
  VITE_SUPABASE_ANON_KEY?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  VAPID_PRIVATE_KEY_JWK?: string
  VAPID_PUBLIC_KEY?: string
  VITE_VAPID_PUBLIC_KEY?: string
  VAPID_SUBJECT?: string
  PUSH_CRON_SECRET?: string
  PUSH_REMINDER_HOUR?: string
  AI_CONFIG_KEYRING?: string
  AI_CONFIG_ACTIVE_KEY_VERSION?: string
  AI_USAGE_RECEIPT_SECRET?: string
  AI_USAGE_MAINTENANCE_SECRET?: string
  AI_ALLOWED_PORTS?: string
  AI_REQUEST_TIMEOUT_MS?: string
  /** Preview-only gate. Production must leave this unset or 'false'. */
  AI_CHAT_ENABLED?: string
  /** Second Preview-only gate for structured write proposals. */
  AI_WRITE_ENABLED?: string
  /** Comma-separated exact branch allowlist for chat; falls back to AI_WRITE_ALLOWED_BRANCHES. */
  AI_CHAT_ALLOWED_BRANCHES?: string
  /** Comma-separated exact branch allowlist for write proposals. */
  AI_WRITE_ALLOWED_BRANCHES?: string
  /** Cloudflare Pages branch name, used as a second production safety gate. */
  CF_PAGES_BRANCH?: string
}

export interface PagesContext {
  waitUntil?:(promise:Promise<unknown>)=>void
  request: Request
  env: Env
  params?: Record<string, string>
  next?: () => Promise<Response>
}

export interface AuthUser {
  userId: string
  token: string
}

export interface PushSubscriptionRow {
  id: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
  user_agent: string | null
  timezone: string
  enabled: boolean
  failure_count: number
  last_sent_at: string | null
  last_error: string | null
  consent_version: string
  created_at: string
  last_seen_at: string
}

export interface PushDeliveryRow {
  id: string
  subscription_id: string
  user_id: string
  task_id: string
  kind: string
  local_date: string
  status: 'pending' | 'sent' | 'failed' | 'invalid'
  attempts: number
  last_attempt_at: string | null
  next_attempt_at: string | null
  sent_at: string | null
  error: string | null
  created_at: string
}

export type FetchLike = typeof fetch
