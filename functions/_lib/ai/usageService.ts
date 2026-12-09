import { HttpError } from '../http'
import { computeAiCost } from '../../../src/lib/ai/cost'
import { aiUsageRawCutoff } from '../../../src/lib/ai/retention'
import {
  aiUsagePeriods,
  localDateKey,
  recentLocalDateKeys,
  isValidTimeZone,
  type AiUsagePeriod,
} from '../../../src/lib/ai/usagePeriods'
import type { AiFeature, AiUsageEvent, AiUsageOverview, AiUsagePeriodSummary, AiUsageStatus } from '../../../src/lib/ai/types'
import type { AiAdminStore, AiUsageQuery } from './store'
import type { AiUsageDailyRow, AiUsageEventRow } from './types'

const FEATURES = new Set<AiFeature>(['query', 'review', 'risk', 'breakdown', 'daily-plan', 'mutate', 'config_test'])
const STATUSES = new Set<AiUsageStatus>(['success', 'invalid_output', 'provider_error', 'timeout'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface AiManualUsageInput {
  providerConfigId?: unknown
  model?: unknown
  feature?: unknown
  status?: unknown
  occurredAt?: unknown
  inputTokens?: unknown
  cachedInputTokens?: unknown
  outputTokens?: unknown
  totalTokens?: unknown
  latencyMs?: unknown
  errorCode?: unknown
  requestId?: unknown
}

export interface AiUsageEventFilters {
  providerConfigId?: unknown
  model?: unknown
  feature?: unknown
  from?: unknown
  to?: unknown
  limit?: unknown
  offset?: unknown
}

function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', `${label}格式无效`)
  const trimmed = value.trim()
  if (required && !trimmed) throw new HttpError(400, 'invalid_request', `${label}不能为空`)
  if (trimmed.length > max) throw new HttpError(400, 'invalid_request', `${label}过长`)
  return trimmed
}

function nullableToken(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 0 || !Number.isInteger(number)) {
    throw new HttpError(400, 'invalid_request', `${label}必须是非负整数`)
  }
  return number
}

function nullableLatency(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 0) throw new HttpError(400, 'invalid_request', '延迟必须是非负数')
  return Math.trunc(number)
}

function nullableString(value: unknown, label: string, max: number): string | null {
  if (value === null || value === undefined || value === '') return null
  return text(value, label, max, false)
}

export function toUsageView(row: AiUsageEventRow): AiUsageEvent {
  return {
    id: row.id,
    userId: row.user_id,
    requestId: row.request_id,
    providerConfigId: row.provider_config_id,
    providerKey: row.provider_key,
    providerName: row.provider_name,
    protocol: row.protocol,
    model: row.model,
    feature: row.feature,
    status: row.status,
    inputTokens: row.input_tokens,
    cachedInputTokens: row.cached_input_tokens,
    outputTokens: row.output_tokens,
    totalTokens: row.total_tokens,
    usageSource: row.usage_source,
    pricingId: row.pricing_id,
    pricingVersion: row.pricing_version,
    priceCurrency: row.price_currency,
    inputPricePerMillion: row.input_price_per_million,
    cachedInputPricePerMillion: row.cached_input_price_per_million,
    outputPricePerMillion: row.output_price_per_million,
    fxRateToCny: row.fx_rate_to_cny,
    inputCostCny: row.input_cost_cny,
    cachedInputCostCny: row.cached_input_cost_cny,
    outputCostCny: row.output_cost_cny,
    totalCostCny: row.total_cost_cny,
    costStatus: row.cost_status,
    latencyMs: row.latency_ms,
    errorCode: row.error_code,
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
    voidedAt: row.voided_at,
    voidedReason: row.voided_reason,
  }
}

export async function createManualUsage(
  userId: string,
  input: AiManualUsageInput,
  store: AiAdminStore,
  now = new Date(),
): Promise<{ event: AiUsageEvent; duplicate: boolean }> {
  const providerConfigId = text(input.providerConfigId, 'Provider 配置', 80)
  const model = text(input.model, '模型', 200)
  const feature = text(input.feature, '功能', 40) as AiFeature
  if (!FEATURES.has(feature)) throw new HttpError(400, 'invalid_request', '功能类型无效')
  const status = text(input.status, '状态', 40) as AiUsageStatus
  if (!STATUSES.has(status)) throw new HttpError(400, 'invalid_request', '用量状态无效')

  const occurredText = typeof input.occurredAt === 'string' && input.occurredAt.trim()
    ? input.occurredAt.trim()
    : now.toISOString()
  const occurredAt = new Date(occurredText)
  if (Number.isNaN(occurredAt.getTime())) throw new HttpError(400, 'invalid_request', '发生时间格式无效')
  if (occurredAt.getTime() > now.getTime() + 5 * 60_000) throw new HttpError(400, 'invalid_request', '发生时间不能晚于当前时间')
  if (occurredAt.toISOString().slice(0, 10) < aiUsageRawCutoff(now)) {
    throw new HttpError(400, 'manual_too_old', '只能补记最近 6 个月内的用量')
  }

  const requestId = input.requestId === undefined || input.requestId === null || input.requestId === ''
    ? crypto.randomUUID()
    : text(input.requestId, '请求 ID', 64)
  if (!UUID.test(requestId)) throw new HttpError(400, 'invalid_request', '请求 ID 必须是 UUID')

  const inputTokens = nullableToken(input.inputTokens, '输入 Token')
  const cachedInputTokens = nullableToken(input.cachedInputTokens, '缓存输入 Token')
  const outputTokens = nullableToken(input.outputTokens, '输出 Token')
  const totalInput = nullableToken(input.totalTokens, '总 Token')
  const totalTokens = totalInput ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null)
  const latencyMs = nullableLatency(input.latencyMs)
  const errorCode = nullableString(input.errorCode, '错误码', 100)

  const config = await store.getProviderConfig(userId, providerConfigId)
  if (!config) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  const pricing = await store.getActivePricing(userId, providerConfigId, model, occurredAt.toISOString())
  const price = pricing
    ? {
        inputPricePerMillion: pricing.input_price_per_million,
        cachedInputPricePerMillion: pricing.cached_input_price_per_million,
        outputPricePerMillion: pricing.output_price_per_million,
      }
    : null
  const cost = computeAiCost({ inputTokens, cachedInputTokens, outputTokens, totalTokens }, price)

  const inserted = await store.insertUsageEvent({
    user_id: userId,
    request_id: requestId,
    provider_config_id: providerConfigId,
    provider_key: config.protocol,
    provider_name: config.name,
    protocol: config.protocol,
    model,
    feature,
    status,
    input_tokens: inputTokens,
    cached_input_tokens: cachedInputTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    usage_source: 'manual',
    pricing_id: pricing?.id ?? null,
    pricing_version: pricing?.pricing_version ?? null,
    price_currency: pricing?.currency ?? null,
    input_price_per_million: pricing?.input_price_per_million ?? null,
    cached_input_price_per_million: pricing?.cached_input_price_per_million ?? null,
    output_price_per_million: pricing?.output_price_per_million ?? null,
    fx_rate_to_cny: pricing?.fx_rate_to_cny ?? null,
    input_cost_cny: cost.inputCostCny,
    cached_input_cost_cny: cost.cachedInputCostCny,
    output_cost_cny: cost.outputCostCny,
    total_cost_cny: cost.totalCostCny,
    cost_status: cost.costStatus,
    latency_ms: latencyMs,
    error_code: errorCode,
    occurred_at: occurredAt.toISOString(),
  })
  if (inserted) return { event: toUsageView(inserted), duplicate: false }

  const existing = await store.getUsageEventByRequestId(userId, requestId)
  if (!existing) throw new HttpError(500, 'ai_usage_write_failed', 'AI 用量写入返回为空')
  return { event: toUsageView(existing), duplicate: true }
}

export async function voidManualUsage(userId: string, id: string, reason: unknown, store: AiAdminStore): Promise<AiUsageEvent> {
  const event = await store.getUsageEventById(userId, id)
  if (!event) throw new HttpError(404, 'ai_usage_not_found', '用量记录不存在')
  if (event.voided_at) throw new HttpError(409, 'already_voided', '该记录已作废')
  if (event.usage_source !== 'manual') throw new HttpError(403, 'ai_usage_immutable', '自动记录不可作废')
  const day = event.occurred_at.slice(0, 10)
  const rollup = await store.getRollupDay(day)
  if (rollup && (rollup.status === 'completed' || rollup.status === 'cleaned')) {
    throw new HttpError(409, 'ai_void_after_rollup', '该 UTC 日已聚合，不能作废；请先单独处理聚合数据')
  }
  const reasonText = reason === undefined || reason === null || reason === ''
    ? null
    : text(reason, '作废原因', 500)
  return toUsageView(await store.voidUsageEvent(userId, id, reasonText))
}

export async function listUsageEvents(userId: string, filters: AiUsageEventFilters, store: AiAdminStore): Promise<{ events: AiUsageEvent[]; hasMore: boolean }> {
  const limit = Math.max(1, Math.min(100, Number(filters.limit) || 50))
  const offset = Math.max(0, Number(filters.offset) || 0)
  const query: AiUsageQuery = { limit, offset }
  if (typeof filters.providerConfigId === 'string' && filters.providerConfigId) query.providerConfigId = filters.providerConfigId
  if (typeof filters.model === 'string' && filters.model) query.model = filters.model
  if (typeof filters.feature === 'string' && filters.feature) query.feature = filters.feature
  if (typeof filters.from === 'string' && filters.from) query.from = filters.from
  if (typeof filters.to === 'string' && filters.to) query.to = filters.to
  const rows = await store.listUsageEvents(userId, query)
  return { events: rows.map(toUsageView), hasMore: rows.length === limit }
}

function emptySummary(): AiUsagePeriodSummary {
  return {
    from: null,
    to: null,
    requests: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    knownCostCny: 0,
    unknownUsageCount: 0,
    unknownCostCount: 0,
  }
}

function addEvent(summary: AiUsagePeriodSummary, event: AiUsageEvent): void {
  summary.requests += 1
  if (event.inputTokens !== null) summary.inputTokens += event.inputTokens
  if (event.cachedInputTokens !== null) summary.cachedInputTokens += event.cachedInputTokens
  if (event.outputTokens !== null) summary.outputTokens += event.outputTokens
  if (event.totalTokens !== null) summary.totalTokens += event.totalTokens
  if (event.totalCostCny !== null) summary.knownCostCny += event.totalCostCny
  if (event.usageSource === 'unknown' || event.inputTokens === null || event.outputTokens === null) summary.unknownUsageCount += 1
  if (event.costStatus === 'unknown') summary.unknownCostCount += 1
}

function addDaily(summary: AiUsagePeriodSummary, row: AiUsageDailyRow): void {
  summary.requests += row.requests
  summary.inputTokens += row.input_tokens
  summary.cachedInputTokens += row.cached_input_tokens
  summary.outputTokens += row.output_tokens
  summary.totalTokens += row.total_tokens
  summary.knownCostCny += row.known_cost_cny
  summary.unknownUsageCount += row.unknown_usage_requests
  summary.unknownCostCount += row.unknown_cost_requests
}

function inPeriod(event: AiUsageEvent, period: AiUsagePeriod): boolean {
  if (!period.from || !period.to) return true
  const time = Date.parse(event.occurredAt)
  return Number.isFinite(time) && time >= Date.parse(period.from) && time < Date.parse(period.to)
}

function buildBreakdown(events: AiUsageEvent[], daily: AiUsageDailyRow[]) {
  const create = () => new Map<string, { label: string; requests: number; totalTokens: number; knownCostCny: number; unknownCostCount: number }>()
  const provider = create()
  const model = create()
  const feature = create()
  const add = (map: ReturnType<typeof create>, key: string, label: string, tokens: number, cost: number | null, unknown: number) => {
    const current = map.get(key) || { label, requests: 0, totalTokens: 0, knownCostCny: 0, unknownCostCount: 0 }
    current.requests += 1
    current.totalTokens += tokens
    current.knownCostCny += cost ?? 0
    current.unknownCostCount += unknown
    map.set(key, current)
  }
  for (const event of events) {
    add(provider, event.providerKey, event.providerName, event.totalTokens ?? 0, event.totalCostCny, event.costStatus === 'unknown' ? 1 : 0)
    add(model, event.model, event.model, event.totalTokens ?? 0, event.totalCostCny, event.costStatus === 'unknown' ? 1 : 0)
    add(feature, event.feature, event.feature, event.totalTokens ?? 0, event.totalCostCny, event.costStatus === 'unknown' ? 1 : 0)
  }
  for (const row of daily) {
    add(provider, row.provider_key, row.provider_name, row.total_tokens, row.known_cost_cny, row.unknown_cost_requests)
    add(model, row.model, row.model, row.total_tokens, row.known_cost_cny, row.unknown_cost_requests)
    add(feature, row.feature, row.feature, row.total_tokens, row.known_cost_cny, row.unknown_cost_requests)
  }
  const rows = (map: ReturnType<typeof create>) => [...map.entries()]
    .map(([key, value]) => ({ key, ...value }))
    .sort((a, b) => b.knownCostCny - a.knownCostCny || b.requests - a.requests)
    .slice(0, 20)
  return { provider: rows(provider), model: rows(model), feature: rows(feature) }
}

export async function usageOverview(
  userId: string,
  timeZoneInput: unknown,
  store: AiAdminStore,
  now = new Date(),
): Promise<AiUsageOverview> {
  const timezone = typeof timeZoneInput === 'string' && isValidTimeZone(timeZoneInput) ? timeZoneInput : 'UTC'
  const cutoff = aiUsageRawCutoff(now)
  const cutoffStart = `${cutoff}T00:00:00.000Z`
  const events: AiUsageEvent[] = []
  let offset = 0
  while (offset < 10_000) {
    const rows = await store.listUsageEvents(userId, { from: cutoffStart, limit: 500, offset })
    events.push(...rows.map(toUsageView))
    if (rows.length < 500) break
    offset += rows.length
  }
  const dailyRows = await store.listUsageDaily(userId, cutoff)
  const daily = dailyRows.map(row => ({
    ...row,
    requests: Number(row.requests),
    failed_requests: Number(row.failed_requests),
    invalid_output_requests: Number(row.invalid_output_requests),
    unknown_usage_requests: Number(row.unknown_usage_requests),
    estimated_usage_requests: Number(row.estimated_usage_requests),
    manual_usage_requests: Number(row.manual_usage_requests ?? 0),
    unknown_cost_requests: Number(row.unknown_cost_requests),
    input_tokens: Number(row.input_tokens),
    cached_input_tokens: Number(row.cached_input_tokens),
    output_tokens: Number(row.output_tokens),
    total_tokens: Number(row.total_tokens),
    known_cost_cny: Number(row.known_cost_cny),
  }))
  const periods = aiUsagePeriods(now, timezone)
  const summaryFor = (period: AiUsagePeriod, includeDaily: boolean): AiUsagePeriodSummary => {
    const summary = emptySummary()
    summary.from = period.localFrom
    summary.to = period.localTo
    for (const event of events) if (inPeriod(event, period)) addEvent(summary, event)
    if (includeDaily) for (const row of daily) addDaily(summary, row)
    return summary
  }
  const today = summaryFor(periods.today, false)
  const week = summaryFor(periods.week, false)
  const month = summaryFor(periods.month, false)
  const all = emptySummary()
  for (const event of events) addEvent(all, event)
  for (const row of daily) addDaily(all, row)
  const trendDates = recentLocalDateKeys(now, timezone, 30)
  const trendMap = new Map(trendDates.map(date => [date, { date, requests: 0, totalTokens: 0, knownCostCny: 0, unknownCostCount: 0 }]))
  for (const event of events) {
    const date = localDateKey(event.occurredAt, timezone)
    const row = trendMap.get(date)
    if (!row) continue
    row.requests += 1
    row.totalTokens += event.totalTokens ?? 0
    row.knownCostCny += event.totalCostCny ?? 0
    if (event.costStatus === 'unknown') row.unknownCostCount += 1
  }
  return {
    timezone,
    generatedAt: now.toISOString(),
    periods: { today, week, month, all },
    trend: [...trendMap.values()],
    breakdown: buildBreakdown(events, daily),
  }
}
