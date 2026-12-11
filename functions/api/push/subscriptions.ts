import { authenticate } from '../../_lib/auth'
import { errorResponse, getRequestId, HttpError, json, methodNotAllowed, readJson } from '../../_lib/http'
import { SupabaseStore } from '../../_lib/store'
import { checkRateLimit } from '../../_lib/rateLimit'
import { isValidTimeZone } from '../../_lib/time'
import { loadVapidConfig } from '../../_lib/webpushCrypto'
import { isValidPushEndpoint, parsePushSubscription } from '../../../src/lib/webPush'
import type { PagesContext } from '../../_lib/types'

interface SubscribeBody {
  subscription?: unknown
  vapidPublicKey?: unknown
  userAgent?: unknown
  timezone?: unknown
  consentVersion?: unknown
}

interface DeleteBody {
  endpoint?: unknown
}

function validateMetadata(body: SubscribeBody) {
  const subscription = parsePushSubscription(body.subscription)
  if (!subscription) throw new HttpError(400, 'invalid_subscription', 'Push 订阅格式无效')
  const timezone = typeof body.timezone === 'string' ? body.timezone.trim() : ''
  if (!timezone || !isValidTimeZone(timezone)) throw new HttpError(400, 'invalid_timezone', '时区无效')
  const userAgent = typeof body.userAgent === 'string' ? body.userAgent.slice(0, 300) : ''
  const consentVersion = typeof body.consentVersion === 'string' ? body.consentVersion.trim().slice(0, 40) : ''
  if (!consentVersion) throw new HttpError(400, 'missing_consent', '缺少授权版本')
  const vapidPublicKey = typeof body.vapidPublicKey === 'string' ? body.vapidPublicKey.trim() : ''
  return { subscription, timezone, userAgent, consentVersion, vapidPublicKey }
}

export async function handleSubscriptions(context: PagesContext, fetcher = fetch): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, DELETE, OPTIONS' } })
  if (request.method !== 'POST' && request.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE', 'OPTIONS'])
  const auth = await authenticate(request, env, fetcher)
  checkRateLimit(`push-subscription:${auth.userId}`, 30, 60_000)
  const store = new SupabaseStore(env, auth.token, false, fetcher, getRequestId(request))
  if (request.method === 'DELETE') {
    const body = await readJson<DeleteBody>(request)
    if (typeof body.endpoint !== 'string' || !isValidPushEndpoint(body.endpoint)) {
      throw new HttpError(400, 'invalid_endpoint', 'Push endpoint 无效')
    }
    await store.deleteSubscriptionByEndpoint(body.endpoint, auth.userId)
    return new Response(null, { status: 204 })
  }

  const body = await readJson<SubscribeBody>(request)
  const { subscription, timezone, userAgent, consentVersion, vapidPublicKey } = validateMetadata(body)
  if (vapidPublicKey) {
    const config = loadVapidConfig(env)
    if (config.publicKey !== vapidPublicKey) {
      throw new HttpError(400, 'vapid_mismatch', '前端 VAPID 公钥与服务端私钥不匹配')
    }
  }
  const existing = await store.findSubscriptionByEndpoint(subscription.endpoint)
  if (existing && existing.user_id !== auth.userId) {
    throw new HttpError(409, 'endpoint_in_use', '该 Push endpoint 已属于其他账号，请先在本机重新订阅')
  }
  const now = new Date().toISOString()
  if (existing) {
    await store.updateSubscriptionByEndpoint(subscription.endpoint, auth.userId, {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: userAgent,
      timezone,
      enabled: true,
      failure_count: 0,
      last_seen_at: now,
      consent_version: consentVersion,
      last_error: null,
    })
    return json({ ok: true, id: existing.id, enabled: true }, 200)
  }
  try {
    const created = await store.insertSubscription({
      user_id: auth.userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: userAgent,
      timezone,
      consent_version: consentVersion,
    })
    return json({ ok: true, id: created.id, enabled: true }, 201)
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error
    const raced = await store.findSubscriptionByEndpoint(subscription.endpoint)
    if (!raced || raced.user_id !== auth.userId) {
      throw new HttpError(409, 'endpoint_in_use', '该 Push endpoint 已属于其他账号，请先在本机重新订阅')
    }
    await store.updateSubscriptionByEndpoint(subscription.endpoint, auth.userId, {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: userAgent,
      timezone,
      enabled: true,
      failure_count: 0,
      last_seen_at: now,
      consent_version: consentVersion,
      last_error: null,
    })
    return json({ ok: true, id: raced.id, enabled: true }, 200)
  }
}

export async function onRequest(context: PagesContext, fetcher = fetch): Promise<Response> {
  try {
    return await handleSubscriptions(context, fetcher)
  } catch (error) {
    return errorResponse(error)
  }
}
