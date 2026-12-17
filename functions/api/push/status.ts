import { pushRecipients } from '../../_lib/pushRecipients'
import { authenticate } from '../../_lib/auth'
import { errorResponse, getRequestId, HttpError, methodNotAllowed, json } from '../../_lib/http'
import { SupabaseStore } from '../../_lib/store'
import { isValidPushEndpoint } from '../../../src/lib/webPush'
import type { PagesContext } from '../../_lib/types'

export async function handleStatus(context: PagesContext, fetcher = fetch): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
  if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
  const auth = await authenticate(request, env, fetcher)
  const store = new SupabaseStore(env, auth.token, false, fetcher, getRequestId(request))
  const endpoint = (new URL(request.url).searchParams.get('endpoint') || '').trim()
  if (endpoint) {
    if (!isValidPushEndpoint(endpoint)) throw new HttpError(400, 'invalid_endpoint', 'Push endpoint 无效')
    const current = await store.findUserSubscriptionByEndpoint(endpoint, auth.userId)
    const grouped = current?.enabled && current.failure_count < 5
      && !pushRecipients(await store.listUserSubscriptions(auth.userId)).some(row => row.id === current.id)
    return json({
      configured: Boolean(env.VAPID_PRIVATE_KEY_JWK && env.VAPID_SUBJECT),
      current: current
        ? { present: true, enabled: current.enabled && current.failure_count < 5, ...(grouped ? { grouped: true } : {}) }
        : { present: false, enabled: false },
    })
  }
  const rows = await store.listUserSubscriptions(auth.userId)
  return json({
    configured: Boolean(env.VAPID_PRIVATE_KEY_JWK && env.VAPID_SUBJECT),
    devices: rows.map(({ user_id, failure_count, consent_version, ...device }) => device),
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
