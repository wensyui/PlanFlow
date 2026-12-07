import { dispatchPush, requireCronSecret } from '../../_lib/dispatch'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../_lib/http'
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
    return json({ ok: true, ...result })
  } catch (error) {
    return errorResponse(error)
  }
}
