import { authenticate } from '../../_lib/auth'
import { errorResponse, getRequestId, HttpError, json, methodNotAllowed, readJson } from '../../_lib/http'
import { SupabaseStore } from '../../_lib/store'
import { checkRateLimit } from '../../_lib/rateLimit'
import { loadVapidConfig, sendWebPush } from '../../_lib/webpushCrypto'
import { isValidPushEndpoint } from '../../../src/lib/webPush'
import type { PagesContext } from '../../_lib/types'

interface TestPushBody {
  endpoint?: unknown
}

export async function handleTestPush(context: PagesContext, fetcher = fetch): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
  const auth = await authenticate(request, env, fetcher)
  checkRateLimit(`push-test:${auth.userId}`, 5, 60_000)
  const body = await readJson<TestPushBody>(request)
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : ''
  if (!endpoint || !isValidPushEndpoint(endpoint)) {
    throw new HttpError(400, 'invalid_endpoint', 'Push endpoint 无效')
  }
  const store = new SupabaseStore(env, auth.token, false, fetcher, getRequestId(request))
  const subscription = await store.getUserSubscriptionByEndpoint(endpoint, auth.userId)
  if (!subscription) throw new HttpError(404, 'subscription_not_found', '当前账号没有该 Push 订阅')
  if (!subscription.enabled || subscription.failure_count >= 5) {
    throw new HttpError(409, 'subscription_disabled', '当前 Push 订阅已停用')
  }
  // Validate VAPID before contacting the Push service; this also avoids a
  // partial test when the server key material is unavailable.
  loadVapidConfig(env)
  const payload = new TextEncoder().encode(JSON.stringify({
    type: 'test',
    title: 'PlanFlow 测试通知',
    body: '这是一条仅发送到当前设备的测试通知。',
    tag: `planflow-test-${crypto.randomUUID()}`,
  }))
  const result = await sendWebPush({
    endpoint: subscription.endpoint,
    p256dh: subscription.p256dh,
    auth: subscription.auth,
  }, payload, env, fetcher)
  return json({
    ok: result.ok,
    status: result.status,
    invalid: result.invalidSubscription,
    retryable: result.retryable,
  })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleTestPush(context)
  } catch (error) {
    return errorResponse(error)
  }
}
