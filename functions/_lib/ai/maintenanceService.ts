import { constantTimeEqual, HttpError, requireEnv } from '../http'
import { canCleanupAiUsageDay } from '../../../src/lib/ai/retention'
import type { AiAdminStore } from './store'
import type { AiUsageDailyRow, AiUsageEventRow } from './types'

export interface AiUsageMaintenanceResult {
  day: string
  action: 'rollup' | 'cleanup'
  sourceEvents: number
  dailyRows: number
  cleanedEvents: number
}

export function requireAiMaintenanceSecret(request: Request, env: { AI_USAGE_MAINTENANCE_SECRET?: string }): void {
  const expected = requireEnv(env.AI_USAGE_MAINTENANCE_SECRET, 'AI_USAGE_MAINTENANCE_SECRET')
  const provided = request.headers.get('x-planflow-ai-maintenance-secret') || ''
  if (!provided || !constantTimeEqual(provided, expected)) {
    throw new HttpError(401, 'invalid_maintenance_secret', '维护密钥无效')
  }
}

function utcDayStart(day: string): number {
  const start = Date.parse(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(start)) throw new HttpError(400, 'invalid_day', '日期格式无效')
  return start
}

function previousUtcDay(now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1))
  return date.toISOString().slice(0, 10)
}

function countUnknownUsage(event: AiUsageEventRow): boolean {
  return event.usage_source === 'unknown' || event.input_tokens === null || event.output_tokens === null
}

function addDailyRow(map: Map<string, AiUsageDailyRow>, event: AiUsageEventRow, now: Date): void {
  const key = `${event.user_id}\u0000${event.provider_key}\u0000${event.model}\u0000${event.feature}`
  const existing = map.get(key)
  const row = existing || {
    user_id: event.user_id,
    usage_date: event.occurred_at.slice(0, 10),
    provider_key: event.provider_key,
    provider_config_id: event.provider_config_id,
    provider_name: event.provider_name,
    model: event.model,
    feature: event.feature,
    requests: 0,
    failed_requests: 0,
    invalid_output_requests: 0,
    unknown_usage_requests: 0,
    estimated_usage_requests: 0,
    manual_usage_requests: 0,
    unknown_cost_requests: 0,
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    known_cost_cny: 0,
    generated_at: now.toISOString(),
  }
  row.requests += 1
  if (event.status === 'provider_error' || event.status === 'timeout') row.failed_requests += 1
  if (event.status === 'invalid_output') row.invalid_output_requests += 1
  if (countUnknownUsage(event)) row.unknown_usage_requests += 1
  if (event.usage_source === 'estimated') row.estimated_usage_requests += 1
  if (event.usage_source === 'manual') row.manual_usage_requests += 1
  if (event.cost_status === 'unknown') row.unknown_cost_requests += 1
  if (event.input_tokens !== null) row.input_tokens += event.input_tokens
  if (event.cached_input_tokens !== null) row.cached_input_tokens += event.cached_input_tokens
  if (event.output_tokens !== null) row.output_tokens += event.output_tokens
  if (event.total_tokens !== null) row.total_tokens += event.total_tokens
  if (event.total_cost_cny !== null) row.known_cost_cny += event.total_cost_cny
  if (row.provider_config_id === null && event.provider_config_id !== null) row.provider_config_id = event.provider_config_id
  map.set(key, row)
}

export async function rollupUtcDay(store: AiAdminStore, day: string, now = new Date()): Promise<AiUsageMaintenanceResult> {
  utcDayStart(day)
  if (day > previousUtcDay(now)) throw new HttpError(400, 'invalid_day', '只能聚合已结束的 UTC 日')
  const rollup = await store.getRollupDay(day)
  if (rollup?.status === 'cleaned') throw new HttpError(409, 'already_cleaned', '该日期已完成清理，不能重新聚合')
  const attempts = (rollup?.attempts ?? 0) + 1
  await store.upsertRollupDay({ usage_date: day, status: 'running', attempts, started_at: now.toISOString(), last_error: null })
  try {
    const events: AiUsageEventRow[] = []
    let offset = 0
    while (offset < 50_000) {
      const rows = await store.listUsageEventsForUtcDay(day, 500, offset)
      events.push(...rows)
      if (rows.length < 500) break
      offset += rows.length
    }
    if (offset >= 50_000) throw new HttpError(413, 'rollup_too_large', '单日明细超过聚合上限，请分批处理')
    const daily = new Map<string, AiUsageDailyRow>()
    for (const event of events) addDailyRow(daily, event, now)
    await store.replaceUsageDaily(day, [...daily.values()])
    const completed = await store.upsertRollupDay({
      usage_date: day,
      status: 'completed',
      attempts,
      source_events: events.length,
      aggregated_rows: daily.size,
      completed_at: now.toISOString(),
      last_error: null,
    })
    return {
      day: completed.usage_date,
      action: 'rollup',
      sourceEvents: events.length,
      dailyRows: daily.size,
      cleanedEvents: completed.cleaned_events,
    }
  } catch (error) {
    await store.upsertRollupDay({
      usage_date: day,
      status: 'failed',
      attempts,
      last_error: (error instanceof Error ? error.message : 'unknown').slice(0, 500),
    }).catch(() => undefined)
    throw error
  }
}

export async function cleanupUtcDay(store: AiAdminStore, day: string, now = new Date()): Promise<AiUsageMaintenanceResult> {
  utcDayStart(day)
  const rollup = await store.getRollupDay(day)
  const currentEventCount = await store.countUsageEventsForUtcDay(day)
  const check = canCleanupAiUsageDay({ day, now, rollup: rollup ? {
    usageDate: rollup.usage_date,
    status: rollup.status,
    attempts: rollup.attempts,
    sourceEvents: Number(rollup.source_events),
    aggregatedRows: Number(rollup.aggregated_rows),
    cleanedEvents: Number(rollup.cleaned_events),
    lastError: rollup.last_error,
    startedAt: rollup.started_at,
    completedAt: rollup.completed_at,
    cleanedAt: rollup.cleaned_at,
  } : null, currentEventCount })
  if (!check.ok) throw new HttpError(409, check.reason || 'cleanup_blocked', '当前日期不满足清理条件')
  const before = currentEventCount
  await store.deleteUsageEventsForUtcDay(day)
  const updated = await store.upsertRollupDay({
    usage_date: day,
    status: 'cleaned',
    cleaned_events: before,
    cleaned_at: now.toISOString(),
  })
  return {
    day: updated.usage_date,
    action: 'cleanup',
    sourceEvents: Number(updated.source_events),
    dailyRows: Number(updated.aggregated_rows),
    cleanedEvents: Number(updated.cleaned_events),
  }
}
