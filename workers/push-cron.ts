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
  if (!response.ok) throw new Error(`dispatch failed: HTTP ${response.status}`)
  return { status: response.status }
}

export default {
  async scheduled(_controller: unknown, env: PushCronEnv, ctx: ScheduledContext): Promise<void> {
    ctx.waitUntil(runScheduled(env))
  },
}
