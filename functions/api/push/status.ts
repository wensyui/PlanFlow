import { authenticate } from '../../_lib/auth'
import { errorResponse, getRequestId, methodNotAllowed, json } from '../../_lib/http'
import { SupabaseStore } from '../../_lib/store'
import type { PagesContext } from '../../_lib/types'

export async function handleStatus(context: PagesContext, fetcher = fetch): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
  if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
  const auth = await authenticate(request, env, fetcher)
  const store = new SupabaseStore(env, auth.token, false, fetcher, getRequestId(request))
  const rows = await store.listUserSubscriptions(auth.userId)
  return json({
    configured: Boolean(env.VAPID_PRIVATE_KEY_JWK && env.VAPID_SUBJECT),
    devices: rows,
    enabled: rows.filter(row => row.enabled).length,
  })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleStatus(context)
  } catch (error) {
    return errorResponse(error)
  }
}
