import { dispatchPush, requireCronSecret } from '../../_lib/dispatch'
import { errorResponse, getRequestId, HttpError, json, methodNotAllowed } from '../../_lib/http'
import { supabaseServiceRoleKey } from '../../_lib/config'
import { SupabaseStore } from '../../_lib/store'
import type { PagesContext } from '../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
  try {
    requireCronSecret(request, env)
    const serviceKey = supabaseServiceRoleKey(env)
    const store = new SupabaseStore(env, serviceKey, true, fetch, getRequestId(request))
    const result = await dispatchPush({ store, env })
    console.log('push_dispatch_result', JSON.stringify({
      subscriptions: result.subscriptions,
      candidates: result.candidates,
      claimed: result.claimed,
      sent: result.sent,
      failed: result.failed,
      invalid: result.invalid,
      skipped: result.skipped,
    }))
    return json({ ok: true, ...result })
  } catch (error) {
    console.error('push_dispatch_failed', JSON.stringify({
      status: error instanceof HttpError ? error.status : 500,
      code: error instanceof HttpError ? error.code : 'internal_error',
    }))
    return errorResponse(error)
  }
}
