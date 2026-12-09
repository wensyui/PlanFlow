import { supabaseServiceRoleKey, supabaseUrl } from '../config'
import { HttpError } from '../http'
import { isDateString } from '../../../src/date'
import type { Env, FetchLike } from '../types'
import type {
  AiModelPricingInsert,
  AiModelPricingRow,
  AiProviderConfigInsert,
  AiProviderConfigPatch,
  AiProviderConfigRow,
  AiProviderConfigSummaryRow,
  AiUsageEventInsert,
  AiUsageEventRow,
  AiUsageRollupDayRow,
  AiUsageRollupDayUpsert,
} from './types'

const SAFE_CONFIG_COLUMNS = [
  'id', 'user_id', 'name', 'protocol', 'base_url', 'default_model_id',
  'is_default', 'enabled', 'last_test_status', 'last_test_at', 'last_test_error',
  'last_test_latency_ms', 'api_key_last4', 'key_updated_at', 'created_at', 'updated_at',
].join(',')

function safeErrorMessage(error: unknown): string {
  const value = error instanceof Error ? error.message.toLowerCase() : ''
  if (!value) return 'none'
  if (value.includes('network connection lost')) return 'network connection lost'
  if (value.includes('fetch failed') || value.includes('failed to fetch')) return 'fetch failed'
  if (value.includes('abort')) return 'aborted'
  if (value.includes('timeout') || value.includes('timed out')) return 'timeout'
  return '[redacted]'
}

function tableOf(path: string): string {
  return (path.split('?', 1)[0] || '').split('/')[0] || 'unknown'
}

/**
 * Service-role access is deliberately limited to the five AI tables.
 * Every query includes a user_id filter derived from the verified JWT.
 */
export class AiAdminStore {
  private base: string
  private serviceKey: string
  private fetcher: FetchLike
  private requestId: string

  constructor(env: Env, requestId = '', fetcher: FetchLike = fetch) {
    this.base = supabaseUrl(env)
    this.serviceKey = supabaseServiceRoleKey(env)
    this.fetcher = fetcher
    this.requestId = requestId || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'unknown')
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('apikey', this.serviceKey)
    headers.set('Authorization', `Bearer ${this.serviceKey}`)
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    const method = (init.method || 'GET').toUpperCase()
    const fetcher = this.fetcher
    let response: Response
    try {
      response = await fetcher(`${this.base}/rest/v1/${path}`, { ...init, headers })
    } catch (error) {
      console.error('ai_store_fetch_failed', {
        requestId: this.requestId,
        method,
        table: tableOf(path),
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorMessage: safeErrorMessage(error),
      })
      throw new HttpError(503, 'ai_database_unavailable', 'AI 数据服务暂不可用')
    }
    return response
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.request(path, init)
    if (!response.ok) {
      throw new HttpError(response.status, 'ai_database_error', 'AI 数据访问失败')
    }
    return await response.json() as T
  }

  private userPath(table: string, userId: string, extra = ''): string {
    const suffix = extra ? `&${extra}` : ''
    return `${table}?user_id=eq.${encodeURIComponent(userId)}${suffix}`
  }

  async listProviderConfigs(userId: string): Promise<AiProviderConfigSummaryRow[]> {
    return await this.requestJson<AiProviderConfigSummaryRow[]>(
      this.userPath('ai_provider_configs', userId, `select=${SAFE_CONFIG_COLUMNS}&order=created_at.desc`),
    )
  }

  async getProviderConfig(userId: string, id: string): Promise<AiProviderConfigRow | null> {
    const rows = await this.requestJson<AiProviderConfigRow[]>(
      this.userPath('ai_provider_configs', userId, `id=eq.${encodeURIComponent(id)}&select=*&limit=1`),
    )
    return rows[0] ?? null
  }

  async getDefaultProviderConfig(userId: string): Promise<AiProviderConfigRow | null> {
    const rows = await this.requestJson<AiProviderConfigRow[]>(
      this.userPath('ai_provider_configs', userId, 'is_default=eq.true&enabled=eq.true&select=*&limit=1'),
    )
    return rows[0] ?? null
  }

  async insertProviderConfig(input: AiProviderConfigInsert): Promise<AiProviderConfigRow> {
    const response = await this.request('ai_provider_configs', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([input]),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_config_write_failed', 'AI 配置写入失败')
    const rows = await response.json() as AiProviderConfigRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_config_write_failed', 'AI 配置写入返回为空')
    return rows[0]
  }

  async updateProviderConfig(userId: string, id: string, patch: AiProviderConfigPatch): Promise<AiProviderConfigRow> {
    const response = await this.request(
      this.userPath('ai_provider_configs', userId, `id=eq.${encodeURIComponent(id)}`),
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_config_write_failed', 'AI 配置更新失败')
    const rows = await response.json() as AiProviderConfigRow[]
    if (!rows[0]) throw new HttpError(404, 'ai_config_not_found', 'AI 配置不存在')
    return rows[0]
  }

  async deleteProviderConfig(userId: string, id: string): Promise<void> {
    const response = await this.request(
      this.userPath('ai_provider_configs', userId, `id=eq.${encodeURIComponent(id)}`),
      { method: 'DELETE' },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_config_delete_failed', 'AI 配置删除失败')
  }

  async clearDefaultProviderConfigs(userId: string): Promise<void> {
    const response = await this.request(
      this.userPath('ai_provider_configs', userId, 'is_default=eq.true'),
      { method: 'PATCH', body: JSON.stringify({ is_default: false }) },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_config_write_failed', 'AI 默认服务切换失败')
  }

  async listPricing(userId: string, providerConfigId: string): Promise<AiModelPricingRow[]> {
    return await this.requestJson<AiModelPricingRow[]>(
      this.userPath('ai_model_pricing', userId, `provider_config_id=eq.${encodeURIComponent(providerConfigId)}&select=*&order=effective_from.desc`),
    )
  }

  async getActivePricing(
    userId: string,
    providerConfigId: string,
    model: string,
    at: string,
  ): Promise<AiModelPricingRow | null> {
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      provider_config_id: `eq.${providerConfigId}`,
      model: `eq.${model}`,
      effective_from: `lte.${at}`,
      or: `(effective_to.is.null,effective_to.gt.${at})`,
      select: '*',
      order: 'effective_from.desc',
      limit: '1',
    })
    const rows = await this.requestJson<AiModelPricingRow[]>(`ai_model_pricing?${params.toString()}`)
    return rows[0] ?? null
  }

  async insertPricing(input: AiModelPricingInsert): Promise<AiModelPricingRow> {
    const response = await this.request('ai_model_pricing', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([input]),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_pricing_write_failed', 'AI 价格写入失败')
    const rows = await response.json() as AiModelPricingRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_pricing_write_failed', 'AI 价格写入返回为空')
    return rows[0]
  }

  /** Returns null when request_id already exists, preserving ledger idempotency. */
  async insertUsageEvent(input: AiUsageEventInsert): Promise<AiUsageEventRow | null> {
    const response = await this.request('ai_usage_events', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([input]),
    })
    if (response.status === 409) return null
    if (!response.ok) throw new HttpError(response.status, 'ai_usage_write_failed', 'AI 用量写入失败')
    const rows = await response.json() as AiUsageEventRow[]
    return rows[0] ?? null
  }

  async countUsageEventsForUtcDay(day: string): Promise<number> {
    if (!isDateString(day)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const start = `${day}T00:00:00.000Z`
    const startMs = Date.parse(start)
    if (!Number.isFinite(startMs)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const end = new Date(startMs + 24 * 60 * 60 * 1000).toISOString()
    const response = await this.request(
      `ai_usage_events?occurred_at=gte.${encodeURIComponent(start)}&occurred_at=lt.${encodeURIComponent(end)}&select=id&limit=1`,
      { headers: { Prefer: 'count=exact' } },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_usage_count_failed', 'AI 用量统计失败')
    const range = response.headers.get('content-range') || ''
    const total = Number(range.split('/')[1])
    return Number.isFinite(total) && total >= 0 ? total : 0
  }

  async getRollupDay(day: string): Promise<AiUsageRollupDayRow | null> {
    const rows = await this.requestJson<AiUsageRollupDayRow[]>(
      `ai_usage_rollup_days?usage_date=eq.${encodeURIComponent(day)}&select=*&limit=1`,
    )
    return rows[0] ?? null
  }

  async upsertRollupDay(input: AiUsageRollupDayUpsert): Promise<AiUsageRollupDayRow> {
    const response = await this.request('ai_usage_rollup_days?on_conflict=usage_date', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([input]),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_rollup_write_failed', 'AI 聚合状态写入失败')
    const rows = await response.json() as AiUsageRollupDayRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_rollup_write_failed', 'AI 聚合状态写入返回为空')
    return rows[0]
  }
}
