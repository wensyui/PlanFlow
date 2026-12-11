/**
 * Separate Cloudflare Worker scheduled entry.
 * Pages Functions have no native scheduled hook; this Worker only POSTs the
 * guarded dispatch endpoint. It must be deployed with a Cron Trigger and the
 * same PUSH_CRON_SECRET as the Pages project. Not configured/deployed here.
 */
export interface PushCronEnv {
  PUSH_DISPATCH_URL?: string
  PUSH_CRON_SECRET?: string
}

export interface ScheduledContext {
  waitUntil(promise: Promise<unknown>): void
}

export async function runScheduled(env: PushCronEnv, fetcher: typeof fetch = fetch): Promise<{ status: number }> {
  const url = (env.PUSH_DISPATCH_URL || '').trim()
  const secret = (env.PUSH_CRON_SECRET || '').trim()
  if (!/^https:\/\//i.test(url)) throw new Error('PUSH_DISPATCH_URL 必须是 HTTPS 地址')
  if (!secret) throw new Error('缺少 PUSH_CRON_SECRET')
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'x-planflow-cron-secret': secret, Accept: 'application/json' },
  })
  if (!response.ok) {
    let code = 'unknown'
    try {
      const text = await response.text()
      const parsed = JSON.parse(text) as { code?: unknown }
      if (typeof parsed.code === 'string' && parsed.code.trim()) code = parsed.code.trim().slice(0, 80)
    } catch {
      // Keep the status-only error; never log the response body.
    }
    throw new Error(`dispatch failed: HTTP ${response.status} (${code})`)
  }
  // A static SPA fallback or proxy can return HTTP 200 HTML. Only the guarded
  // dispatch JSON with ok=true may be treated as a successful run.
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    throw new Error(`dispatch returned non-JSON response: HTTP ${response.status}`)
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error(`dispatch returned invalid JSON: HTTP ${response.status}`)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || (body as { ok?: unknown }).ok !== true) {
    throw new Error('dispatch response did not report ok=true')
  }
  const record = body as Record<string, unknown>
  const count = (key: string) => typeof record[key] === 'number' ? record[key] : null
  console.log('push_cron_dispatch_ok', JSON.stringify({
    status: response.status,
    subscriptions: count('subscriptions'),
    candidates: count('candidates'),
    claimed: count('claimed'),
    sent: count('sent'),
    failed: count('failed'),
    invalid: count('invalid'),
    skipped: count('skipped'),
  }))
  return { status: response.status }
}

export default {
  async scheduled(_controller: unknown, env: PushCronEnv, ctx: ScheduledContext): Promise<void> {
    ctx.waitUntil(runScheduled(env))
  },
}
