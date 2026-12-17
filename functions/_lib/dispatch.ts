import { buildPushMessage, collectPushReminders } from '../../src/lib/webPush'
import { normalizeProjects } from '../../src/normalize'
import type { PushReminder } from '../../src/lib/webPush'
import { HttpError, constantTimeEqual } from './http'
import { localDateTimeForZone } from './time'
import { loadVapidConfig, sendWebPush, type PushSendResult } from './webpushCrypto'
import type { PushStore } from './store'
import type { Env, FetchLike, PushDeliveryRow, PushSubscriptionRow } from './types'

const MAX_SUBSCRIPTIONS = 500
const MAX_REMINDERS_PER_SUBSCRIPTION = 50
const MAX_DELIVERIES_PER_RUN = 200
const RETRY_DELAYS_MINUTES = [5, 15, 60]
const STALE_PENDING_MS = 10 * 60 * 1000

export interface DispatchDependencies {
  store: PushStore
  env: Env
  fetcher?: FetchLike
  now?: Date
  send?: (subscription: PushSubscriptionRow, reminder: PushReminder, env: Env, fetcher: FetchLike) => Promise<PushSendResult>
}

export interface DispatchResult {
  subscriptions: number
  candidates: number
  claimed: number
  sent: number
  failed: number
  invalid: number
  skipped: number
}

function iso(value: Date): string {
  return value.toISOString()
}

function retryAt(now: Date, attempts: number): string {
  const minutes = RETRY_DELAYS_MINUTES[Math.min(attempts, RETRY_DELAYS_MINUTES.length - 1)]
  return iso(new Date(now.getTime() + minutes * 60 * 1000))
}

async function claimDelivery(
  store: PushStore,
  subscription: PushSubscriptionRow,
  reminder: PushReminder,
  localDate: string,
  now: Date,
): Promise<PushDeliveryRow | null> {
  const existing = await store.getDelivery(subscription.id, reminder.taskId, reminder.kind, localDate)
  if (existing) {
    if (existing.status === 'sent' || existing.status === 'invalid') return null
    const lastAttempt = Date.parse(existing.last_attempt_at || existing.created_at)
    if (existing.status === 'pending' && Number.isFinite(lastAttempt) && now.getTime() - lastAttempt < STALE_PENDING_MS) return null
    if (existing.status === 'failed') {
      if (existing.attempts >= RETRY_DELAYS_MINUTES.length) return null
      if (existing.next_attempt_at) {
        const next = Date.parse(existing.next_attempt_at)
        if (Number.isFinite(next) && next > now.getTime()) return null
      }
    }
    const attempts = existing.attempts + 1
    await store.updateDelivery(existing.id, {
      status: 'pending',
      attempts,
      last_attempt_at: iso(now),
      next_attempt_at: null,
    })
    return { ...existing, status: 'pending', attempts, last_attempt_at: iso(now), next_attempt_at: null }
  }
  const created = await store.insertDelivery({
    subscription_id: subscription.id,
    user_id: subscription.user_id,
    task_id: reminder.taskId,
    kind: reminder.kind,
    local_date: localDate,
    last_attempt_at: iso(now),
  })
  return created
}

async function handleFailure(
  store: PushStore,
  subscription: PushSubscriptionRow,
  delivery: PushDeliveryRow,
  result: PushSendResult,
  now: Date,
): Promise<'failed' | 'invalid'> {
  console.log('push_delivery_failure', JSON.stringify({
    status: result.status,
    invalid: result.invalidSubscription,
    retryable: result.retryable,
  }))
  if (result.invalidSubscription) {
    await store.updateDelivery(delivery.id, {
      status: 'invalid',
      last_attempt_at: iso(now),
      error: `HTTP ${result.status}`,
    }).catch(() => undefined)
    await store.deleteSubscriptionById(subscription.id)
    return 'invalid'
  }
  const attempts = result.retryable ? Math.max(1, delivery.attempts) : Math.max(RETRY_DELAYS_MINUTES.length, delivery.attempts)
  await store.updateDelivery(delivery.id, {
    status: 'failed',
    attempts,
    last_attempt_at: iso(now),
    next_attempt_at: result.retryable && attempts < RETRY_DELAYS_MINUTES.length ? retryAt(now, attempts - 1) : null,
    error: `HTTP ${result.status}`,
  })
  await store.incrementFailure(subscription.id, `HTTP ${result.status}`).catch(() => undefined)
  return 'failed'
}

export async function dispatchPush(deps: DispatchDependencies): Promise<DispatchResult> {
  const now = deps.now ?? new Date()
  const fetcher = deps.fetcher ?? fetch
  if (!deps.send) loadVapidConfig(deps.env)
  const send = deps.send ?? ((subscription, reminder, env, fetchImpl) => sendWebPush(
    subscription,
    new TextEncoder().encode(JSON.stringify(buildPushMessage(reminder))),
    env,
    fetchImpl,
    now,
  ))
  const reminderHour = Math.max(0, Math.min(23, Number(deps.env.PUSH_REMINDER_HOUR ?? 9) || 9))
  const subscriptions = await deps.store.listEnabledSubscriptions(MAX_SUBSCRIPTIONS)
  const counts: DispatchResult = {
    subscriptions: subscriptions.length,
    candidates: 0,
    claimed: 0,
    sent: 0,
    failed: 0,
    invalid: 0,
    skipped: 0,
  }

  for (const subscription of subscriptions) {
    if (subscription.failure_count >= 5) {
      counts.skipped += 1
      continue
    }
    const local = localDateTimeForZone(now, subscription.timezone)
    if (!local) continue
    const rawProjects = await deps.store.getProjects(subscription.user_id)
    if (!rawProjects) continue
    const normalized = normalizeProjects(rawProjects)
    const reminders = collectPushReminders(normalized.projects, local.date, {
      ownerKey: subscription.user_id,
      localTime: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
      fallbackTime: `${String(reminderHour).padStart(2, '0')}:00`,
    }).slice(0, MAX_REMINDERS_PER_SUBSCRIPTION)
    counts.candidates += reminders.length
    for (const reminder of reminders) {
      if (counts.claimed >= MAX_DELIVERIES_PER_RUN) return counts
      const delivery = await claimDelivery(deps.store, subscription, reminder, local.date, now)
      if (!delivery) {
        counts.skipped += 1
        continue
      }
      counts.claimed += 1
      try {
        const result = await send(subscription, reminder, deps.env, fetcher)
        if (result.ok) {
          await deps.store.updateDelivery(delivery.id, {
            status: 'sent',
            sent_at: iso(now),
            last_attempt_at: iso(now),
            error: null,
          })
          await deps.store.updateSubscriptionByEndpoint(subscription.endpoint, subscription.user_id, {
            last_sent_at: iso(now),
            last_error: null,
            failure_count: 0,
          })
          counts.sent += 1
        } else {
          const outcome = await handleFailure(deps.store, subscription, delivery, result, now)
          counts[outcome] += 1
          if (outcome === 'invalid') break
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '推送发送异常'
        await deps.store.updateDelivery(delivery.id, {
          status: 'failed',
          attempts: delivery.attempts,
          last_attempt_at: iso(now),
          next_attempt_at: retryAt(now, Math.max(0, delivery.attempts - 1)),
          error: message.slice(0, 200),
        }).catch(() => undefined)
        await deps.store.incrementFailure(subscription.id, message).catch(() => undefined)
        counts.failed += 1
      }
    }
  }
  return counts
}

export function requireCronSecret(request: Request, env: Env): void {
  const expected = env.PUSH_CRON_SECRET
  const provided = request.headers.get('x-planflow-cron-secret') || ''
  if (!expected) throw new HttpError(503, 'missing_config', '服务端未配置 PUSH_CRON_SECRET')
  if (!provided || !constantTimeEqual(provided, expected)) {
    throw new HttpError(401, 'invalid_cron_secret', 'Cron 认证失败')
  }
}
