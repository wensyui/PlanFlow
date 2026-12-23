import { supabaseServiceRoleKey, supabaseUrl } from '../config'
import { HttpError } from '../http'
import { officialDeepSeek, rateFor, PRICE_TTL, type PriceEdition, type RateSheet, type PriceMode } from '../../../src/lib/ai/deepseekRates'
import { refreshRates } from './officialRates'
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
  AiUsageDailyRow,
  AiUsageRollupDayRow,
  AiUsageRollupDayUpsert,
} from './types'
import type {
  AiChatAssistantMessageInsert,
  AiChatAssistantMessagePatch,
  AiChatConversationRow,
  AiChatMessageRow,
  AiChatTrimRow,
  AiChatUserMessageInsert,
} from './conversationTypes'
import { chatTrimCutoff } from './chatTrim'

const SAFE_CONFIG_COLUMNS = [
  'id', 'user_id', 'name', 'protocol', 'base_url', 'default_model_id',
  'is_default', 'enabled', 'last_test_status', 'last_test_at', 'last_test_error',
  'last_test_latency_ms', 'api_key_last4', 'key_updated_at', 'created_at', 'updated_at',
].join(',')

const SAFE_USAGE_COLUMNS = [
  'id', 'user_id', 'request_id', 'provider_config_id', 'provider_key', 'provider_name',
  'protocol', 'model', 'feature', 'status', 'input_tokens', 'cached_input_tokens',
  'output_tokens', 'total_tokens', 'usage_source', 'pricing_id', 'pricing_version',
  'price_currency', 'input_price_per_million', 'cached_input_price_per_million',
  'output_price_per_million', 'fx_rate_to_cny', 'input_cost_cny',
  'cached_input_cost_cny', 'output_cost_cny', 'total_cost_cny', 'cost_status',
  'latency_ms', 'error_code', 'occurred_at', 'created_at', 'voided_at', 'voided_reason',
].join(',')

export interface AiUsageQuery {
  providerConfigId?: string
  model?: string
  feature?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

function safeErrorMessage(error: unknown): string {
  const value = error instanceof Error ? error.message.toLowerCase() : ''
  if (!value) return 'none'
  if (value.includes('network connection lost')) return 'network connection lost'
  if (value.includes('fetch failed') || value.includes('failed to fetch')) return 'fetch failed'
  if (value.includes('abort')) return 'aborted'
  if (value.includes('timeout') || value.includes('timed out')) return 'timeout'
  return '[redacted]'
}

/** Keep diagnostic logs free of keys, tokens and oversized payloads. */
function sanitizeLogText(value: unknown): string {
  if (typeof value !== 'string') return 'none'
  let text = value.replace(/\s+/g, ' ').trim()
  text = text
    .replace(/(bearer\s+)[^\s,;]+/gi, '$1[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
    .replace(/(apikey=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(token=)[^&\s]+/gi, '$1[redacted]')
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

async function readHttpErrorDetail(response: Response): Promise<{ code: string | null; message: string }> {
  try {
    const text = await response.text()
    if (!text) return { code: null, message: 'none' }
    try {
      const parsed = JSON.parse(text) as { code?: unknown; message?: unknown }
      return {
        code: typeof parsed.code === 'string' ? sanitizeLogText(parsed.code) : null,
        message: sanitizeLogText(typeof parsed.message === 'string' ? parsed.message : text),
      }
    } catch {
      return { code: null, message: sanitizeLogText(text) }
    }
  } catch {
    return { code: null, message: 'unreadable' }
  }
}

function tableOf(path: string): string {
  return (path.split('?', 1)[0] || '').split('/')[0] || 'unknown'
}

/**
 * Service-role access is deliberately limited to the AI configuration,
 * pricing, usage and chat tables. Every query includes a user_id filter
 * derived from the verified JWT (service-only rollup queries are the explicit
 * exception and are never exposed to the browser).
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

  async editions(limit=12,query=''){
    return this.requestJson<PriceEdition[]>(`ai_deepseek_rates?select=*&order=effective_at.desc&limit=${limit}${query}`)
  }

  async latestEdition(at?:string){
    return (await this.editions(1,at?'&effective_at=lte.'+encodeURIComponent(at):''))[0]??null
  }

  async publishEdition(rates:RateSheet,checked:string){
    const response=await this.request('rpc/publish_deepseek_rates',{
      method:'POST',body:JSON.stringify({p_rates:rates,p_checked:checked})
    })
    if(!response.ok){
      const error=await response.json().catch(()=>null) as {code?:unknown}|null
      const code=String(error?.code??'')
      console.warn('deepseek_rate_rpc_failed',response.status,/^[A-Z0-9]{5,10}$/.test(code)?code:'unknown')
      throw new HttpError(response.status,'price_rpc_failed','价格版本保存失败')
    }
    const result=await response.json() as PriceEdition[]|PriceEdition
    const edition=Array.isArray(result)?result[0]:result
    if(!edition?.id)throw new Error('No edition')
    return edition
  }

  async setRateMode(userId:string,id:string,mode:PriceMode,edition:string|null){
    const rows=await this.requestJson<{id:string}[]>(this.userPath('ai_provider_configs',userId,'id=eq.'+encodeURIComponent(id)+'&select=id'),{
      method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({price_mode:mode,locked_edition:edition})
    })
    if(!rows.length)throw new HttpError(404,'invalid_request','配置不存在')
  }

  async getActivePricing(
    userId: string,
    providerConfigId: string,
    model: string,
    at: string,
    config?:AiProviderConfigRow,
    historical=false,
  ): Promise<AiModelPricingRow | null> {
    if(config?.id===providerConfigId&&config.user_id===userId&&officialDeepSeek(config.base_url)
      &&(config.price_mode==='official'||config.price_mode==='locked')){
      const locked=config.price_mode==='locked'
      const snapshot=locked
        ?(await this.editions(1,'&id=eq.'+encodeURIComponent(config.locked_edition??'')))[0]
        :historical?await this.latestEdition(at):(await refreshRates(this)).edition
      if(snapshot){
        const time=Date.parse(at)
        const edition=!locked&&Date.parse(snapshot.effective_at)>time
          ?(await this.latestEdition(at)??snapshot):snapshot
        const rate=rateFor(edition,model,time)
        const stale=!rate?.known||(!locked&&(time-Date.parse(edition.checked_at)>PRICE_TTL||time<Date.parse(edition.effective_at)))
        if(rate&&(!historical||time>=Date.parse(edition.effective_at)))return {
          id:'',user_id:userId,provider_config_id:providerConfigId,model,currency:'CNY',
          input_price_per_million:rate.input,cached_input_price_per_million:rate.cached,output_price_per_million:rate.output,
          fx_rate_to_cny:1,fx_rate_date:null,created_at:edition.effective_at,effective_from:edition.effective_at,effective_to:null,
          pricing_version:`ds:${locked?'locked':'official'}:${rate.period}:${stale?'estimate':'valid'}:${edition.id}`,
        }
      }
    }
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

  async getPricingById(userId: string, id: string): Promise<AiModelPricingRow | null> {
    const params = new URLSearchParams({ user_id: `eq.${userId}`, id: `eq.${id}`, select: '*', limit: '1' })
    const rows = await this.requestJson<AiModelPricingRow[]>(`ai_model_pricing?${params.toString()}`)
    return rows[0] ?? null
  }

  async updatePricing(
    userId: string,
    id: string,
    patch: Pick<AiModelPricingRow, 'input_price_per_million' | 'cached_input_price_per_million' | 'output_price_per_million'>,
  ): Promise<AiModelPricingRow> {
    const params = new URLSearchParams({ user_id: `eq.${userId}`, id: `eq.${id}`, effective_to: 'is.null' })
    const response = await this.request(`ai_model_pricing?${params.toString()}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_pricing_write_failed', 'AI 价格更新失败')
    const rows = await response.json() as AiModelPricingRow[]
    if (!rows[0]) throw new HttpError(409, 'ai_pricing_not_active', '当前价格已变更，请刷新后重试')
    return rows[0]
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

  async closeActivePricing(userId: string, providerConfigId: string, model: string, effectiveTo: string): Promise<void> {
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      provider_config_id: `eq.${providerConfigId}`,
      model: `eq.${model}`,
      effective_to: 'is.null',
    })
    const response = await this.request(`ai_model_pricing?${params.toString()}`, {
      method: 'PATCH',
      body: JSON.stringify({ effective_to: effectiveTo }),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_pricing_write_failed', 'AI 价格版本切换失败')
  }

  async reopenPricing(userId: string, pricingId: string): Promise<void> {
    const params = new URLSearchParams({ user_id: `eq.${userId}`, id: `eq.${pricingId}` })
    const response = await this.request(`ai_model_pricing?${params.toString()}`, {
      method: 'PATCH',
      body: JSON.stringify({ effective_to: null }),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_pricing_write_failed', 'AI 价格版本恢复失败')
  }

  async listUsageEvents(userId: string, query: AiUsageQuery = {}): Promise<AiUsageEventRow[]> {
    const limit = Math.max(1, Math.min(500, Math.trunc(query.limit ?? 100)))
    const offset = Math.max(0, Math.trunc(query.offset ?? 0))
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      select: SAFE_USAGE_COLUMNS,
      order: 'occurred_at.desc',
      limit: String(limit),
      offset: String(offset),
      voided_at: 'is.null',
    })
    if (query.providerConfigId) params.set('provider_config_id', `eq.${query.providerConfigId}`)
    if (query.model) params.set('model', `eq.${query.model}`)
    if (query.feature) params.set('feature', `eq.${query.feature}`)
    if (query.from) params.append('occurred_at', `gte.${query.from}`)
    if (query.to) params.append('occurred_at', `lt.${query.to}`)
    return await this.requestJson<AiUsageEventRow[]>(`ai_usage_events?${params.toString()}`)
  }

  /** Global day query is reserved for the protected rollup/cleanup job. */
  async listUsageEventsForUtcDay(day: string, limit = 500, offset = 0): Promise<AiUsageEventRow[]> {
    const start = `${day}T00:00:00.000Z`
    const startMs = Date.parse(start)
    if (!Number.isFinite(startMs)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const end = new Date(startMs + 86_400_000).toISOString()
    const params = new URLSearchParams({
      occurred_at: `gte.${start}`,
      select: SAFE_USAGE_COLUMNS,
      order: 'occurred_at.asc',
      limit: String(Math.max(1, Math.min(500, Math.trunc(limit)))),
      offset: String(Math.max(0, Math.trunc(offset))),
      voided_at: 'is.null',
    })
    params.append('occurred_at', `lt.${end}`)
    return await this.requestJson<AiUsageEventRow[]>(`ai_usage_events?${params.toString()}`)
  }

  async listUsageDaily(userId: string, beforeDate?: string): Promise<AiUsageDailyRow[]> {
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      select: '*',
      order: 'usage_date.asc',
    })
    if (beforeDate) params.set('usage_date', `lt.${beforeDate}`)
    return await this.requestJson<AiUsageDailyRow[]>(`ai_usage_daily?${params.toString()}`)
  }

  async listAllUsageDaily(beforeDate?: string): Promise<AiUsageDailyRow[]> {
    const params = new URLSearchParams({ select: '*', order: 'usage_date.asc' })
    if (beforeDate) params.set('usage_date', `lt.${beforeDate}`)
    return await this.requestJson<AiUsageDailyRow[]>(`ai_usage_daily?${params.toString()}`)
  }

  async replaceUsageDaily(day: string, rows: AiUsageDailyRow[]): Promise<void> {
    const deleteResponse = await this.request(`ai_usage_daily?usage_date=eq.${encodeURIComponent(day)}`, { method: 'DELETE' })
    if (!deleteResponse.ok) throw new HttpError(deleteResponse.status, 'ai_rollup_write_failed', 'AI 日聚合清理失败')
    if (rows.length === 0) return
    const response = await this.request('ai_usage_daily', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(rows),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_rollup_write_failed', 'AI 日聚合写入失败')
  }

  async deleteUsageEventsForUtcDay(day: string): Promise<void> {
    const start = `${day}T00:00:00.000Z`
    const startMs = Date.parse(start)
    if (!Number.isFinite(startMs)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const end = new Date(startMs + 86_400_000).toISOString()
    const params = new URLSearchParams({ occurred_at: `gte.${start}` })
    params.append('occurred_at', `lt.${end}`)
    const response = await this.request(`ai_usage_events?${params.toString()}`, { method: 'DELETE' })
    if (!response.ok) throw new HttpError(response.status, 'ai_rollup_cleanup_failed', 'AI 明细清理失败')
  }

  async listRollupDays(from?: string, to?: string): Promise<AiUsageRollupDayRow[]> {
    const params = new URLSearchParams({ select: '*', order: 'usage_date.asc' })
    if (from) params.set('usage_date', `gte.${from}`)
    if (to) params.set('usage_date', `lt.${to}`)
    return await this.requestJson<AiUsageRollupDayRow[]>(`ai_usage_rollup_days?${params.toString()}`)
  }


  /** Returns null when request_id already exists, preserving ledger idempotency. */
  async insertUsageEvent(input: AiUsageEventInsert): Promise<AiUsageEventRow | null> {
    const response = await this.request('ai_usage_events', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([input]),
    })
    if (response.status === 409) return null
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response)
      console.error('ai_usage_insert_failed', {
        requestId: this.requestId,
        status: response.status,
        code: detail.code,
        message: detail.message,
      })
      throw new HttpError(response.status, 'ai_usage_write_failed', 'AI 用量写入失败')
    }
    const rows = await response.json() as AiUsageEventRow[]
    return rows[0] ?? null
  }

  async getUsageEventById(userId: string, id: string): Promise<AiUsageEventRow | null> {
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      id: `eq.${id}`,
      select: SAFE_USAGE_COLUMNS,
      limit: '1',
    })
    const rows = await this.requestJson<AiUsageEventRow[]>(`ai_usage_events?${params.toString()}`)
    return rows[0] ?? null
  }

  async voidUsageEvent(userId: string, id: string, reason: string | null): Promise<AiUsageEventRow> {
    const params = new URLSearchParams({ user_id: `eq.${userId}`, id: `eq.${id}`, voided_at: 'is.null' })
    const response = await this.request(`ai_usage_events?${params.toString()}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ voided_at: new Date().toISOString(), voided_reason: reason }),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_usage_void_failed', '补记作废失败')
    const rows = await response.json() as AiUsageEventRow[]
    if (!rows[0]) throw new HttpError(404, 'ai_usage_not_found', '用量记录不存在或已作废')
    return rows[0]
  }

  async deleteUsageEvent(userId: string, id: string): Promise<boolean> {
    const params = new URLSearchParams({ user_id: `eq.${userId}`, id: `eq.${id}`, usage_source: 'eq.manual' })
    const response = await this.request(`ai_usage_events?${params.toString()}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' },
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_usage_delete_failed', '补记删除失败')
    const rows = await response.json() as AiUsageEventRow[]
    return rows.length > 0
  }

  async getUsageEventByRequestId(userId: string, requestId: string): Promise<AiUsageEventRow | null> {
    const params = new URLSearchParams({
      user_id: `eq.${userId}`,
      request_id: `eq.${requestId}`,
      select: SAFE_USAGE_COLUMNS,
      limit: '1',
    })
    const rows = await this.requestJson<AiUsageEventRow[]>(`ai_usage_events?${params.toString()}`)
    return rows[0] ?? null
  }


  async countUsageEventsForUtcDay(day: string): Promise<number> {
    if (!isDateString(day)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const start = `${day}T00:00:00.000Z`
    const startMs = Date.parse(start)
    if (!Number.isFinite(startMs)) throw new HttpError(400, 'invalid_day', '日期格式无效')
    const end = new Date(startMs + 24 * 60 * 60 * 1000).toISOString()
    const response = await this.request(
      `ai_usage_events?occurred_at=gte.${encodeURIComponent(start)}&occurred_at=lt.${encodeURIComponent(end)}&voided_at=is.null&select=id&limit=1`,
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

  // -------------------------------------------------------------------------
  // Single AI chat conversation. Chat history is deliberately separate from
  // user_projects and only written through this service-role store.
  // -------------------------------------------------------------------------

  private async findConversation(userId: string): Promise<AiChatConversationRow | null> {
    const rows = await this.requestJson<AiChatConversationRow[]>(
      `ai_chat_conversations?user_id=eq.${encodeURIComponent(userId)}&select=*&limit=1`,
    )
    return rows[0] ?? null
  }

  async getOrCreateConversation(userId: string): Promise<AiChatConversationRow> {
    const existing = await this.findConversation(userId)
    if (existing) return existing
    const response = await this.request('ai_chat_conversations', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([{ user_id: userId }]),
    })
    if (response.status === 409) {
      const raced = await this.findConversation(userId)
      if (raced) return raced
      throw new HttpError(409, 'ai_chat_conversation_conflict', 'AI 会话创建冲突，请重试')
    }
    if (!response.ok) throw new HttpError(response.status, 'ai_chat_conversation_failed', 'AI 会话创建失败')
    const rows = await response.json() as AiChatConversationRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_chat_conversation_failed', 'AI 会话创建返回为空')
    return rows[0]
  }

  async listRecentChatMessages(
    userId: string,
    conversationId: string,
    generation: number,
    limit = 20,
  ): Promise<AiChatMessageRow[]> {
    const safeLimit = Math.max(1, Math.min(300, Math.trunc(limit)))
    const rows = await this.requestJson<AiChatMessageRow[]>(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&conversation_id=eq.${encodeURIComponent(conversationId)}`
      + `&generation=eq.${encodeURIComponent(String(generation))}`
      + `&select=*&order=seq.desc&limit=${safeLimit}`,
    )
    return rows.reverse()
  }

  async findChatUserMessage(
    userId: string,
    conversationId: string,
    clientMessageId: string,
  ): Promise<AiChatMessageRow | null> {
    const rows = await this.requestJson<AiChatMessageRow[]>(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&conversation_id=eq.${encodeURIComponent(conversationId)}`
      + `&client_message_id=eq.${encodeURIComponent(clientMessageId)}`
      + '&select=*&limit=1',
    )
    return rows[0] ?? null
  }

  async findChatAssistantReply(
    userId: string,
    conversationId: string,
    userMessageId: string,
  ): Promise<AiChatMessageRow | null> {
    const rows = await this.requestJson<AiChatMessageRow[]>(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&conversation_id=eq.${encodeURIComponent(conversationId)}`
      + `&reply_to_message_id=eq.${encodeURIComponent(userMessageId)}`
      + '&select=*&limit=1',
    )
    return rows[0] ?? null
  }

  async getChatMessage(userId: string, messageId: string): Promise<AiChatMessageRow | null> {
    const rows = await this.requestJson<AiChatMessageRow[]>(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&id=eq.${encodeURIComponent(messageId)}`
      + '&select=*&limit=1',
    )
    return rows[0] ?? null
  }

  async updateChatOperation(
    userId: string,
    messageId: string,
    operation: unknown,
  ): Promise<boolean> {
    const response = await this.request(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&id=eq.${encodeURIComponent(messageId)}`
      + '&role=eq.assistant',
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ operation, updated_at: new Date().toISOString() }),
      },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_chat_message_failed', 'AI 操作状态更新失败')
    const rows = await response.json() as AiChatMessageRow[]
    return rows.length > 0
  }

  // Insert both sides in one statement. The generation guard rejects late replies after a clear.
  async saveAgentTurn(userId: string, generation: number, question: string, answer: string, model: string, requestId: string, usage?: import('./conversationTypes').AiChatMessageUsage) {
    const conversation = await this.getOrCreateConversation(userId)
    if (Number(conversation.generation) !== generation) return false
    const parent = crypto.randomUUID()
    const common = { conversation_id: conversation.id, generation, user_id: userId, model, request_id: requestId,
      status: 'complete', feature: 'query' }
    const response = await this.request('ai_chat_messages', {
      method: 'POST',
      body: JSON.stringify([
        { ...common, id: parent, role: 'user', content: question, usage: null, client_message_id: 'agent-' + parent, reply_to_message_id: null },
        { ...common, id: crypto.randomUUID(), role: 'assistant', content: answer, usage: usage ?? null, client_message_id: null, reply_to_message_id: parent },
      ]),
    })
    if (!response.ok) return false
    await this.trimChatMessages(userId, conversation.id, generation).catch(() => undefined)
    return true
  }

  async insertChatUserMessage(
    input: AiChatUserMessageInsert,
  ): Promise<{ message: AiChatMessageRow; duplicate: boolean }> {
    const response = await this.request('ai_chat_messages', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([{
        conversation_id: input.conversation_id,
        user_id: input.user_id,
        generation: input.generation,
        role: 'user',
        status: 'complete',
        feature: input.feature,
        content: input.content,
        client_message_id: input.client_message_id,
        request_id: input.request_id,
        model: input.model,
      }]),
    })
    if (response.status === 409) {
      const existing = await this.findChatUserMessage(input.user_id, input.conversation_id, input.client_message_id)
      if (!existing) throw new HttpError(409, 'ai_chat_message_conflict', 'AI 消息写入冲突，请重试')
      return { message: existing, duplicate: true }
    }
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response)
      if (detail.code === '40001' || detail.message.includes('generation is stale')) {
        throw new HttpError(409, 'ai_chat_generation_stale', '会话已清除，请重新发送')
      }
      throw new HttpError(response.status, 'ai_chat_message_failed', 'AI 消息写入失败')
    }
    const rows = await response.json() as AiChatMessageRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_chat_message_failed', 'AI 消息写入返回为空')
    return { message: rows[0], duplicate: false }
  }

  async insertChatAssistantMessage(input: AiChatAssistantMessageInsert): Promise<AiChatMessageRow> {
    const response = await this.request('ai_chat_messages', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([{
        conversation_id: input.conversation_id,
        user_id: input.user_id,
        generation: input.generation,
        role: 'assistant',
        status: 'streaming',
        feature: input.feature,
        content: '',
        reply_to_message_id: input.reply_to_message_id,
        request_id: input.request_id,
        model: input.model,
      }]),
    })
    if (response.status === 409) {
      const existing = await this.findChatAssistantReply(input.user_id, input.conversation_id, input.reply_to_message_id)
      if (!existing) throw new HttpError(409, 'ai_chat_message_conflict', 'AI 回复写入冲突，请重试')
      return existing
    }
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response)
      if (detail.code === '40001' || detail.message.includes('generation is stale')) {
        throw new HttpError(409, 'ai_chat_generation_stale', '会话已清除，请重新发送')
      }
      throw new HttpError(response.status, 'ai_chat_message_failed', 'AI 回复写入失败')
    }
    const rows = await response.json() as AiChatMessageRow[]
    if (!rows[0]) throw new HttpError(500, 'ai_chat_message_failed', 'AI 回复写入返回为空')
    return rows[0]
  }

  async updateChatAssistantMessage(
    userId: string,
    messageId: string,
    generation: number,
    patch: AiChatAssistantMessagePatch,
  ): Promise<boolean> {
    const response = await this.request(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&id=eq.${encodeURIComponent(messageId)}`
      + `&generation=eq.${encodeURIComponent(String(generation))}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
      },
    )
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response)
      // The generation guard uses 40001. A clear during streaming must be
      // reported as stale, not as a generic database failure.
      if (detail.code === '40001' || detail.message.includes('generation is stale')) return false
      throw new HttpError(response.status, 'ai_chat_message_failed', 'AI 回复更新失败')
    }
    const rows = await response.json() as AiChatMessageRow[]
    return rows.length > 0
  }

  /**
   * Keeps the newest whole turns within 300 messages / 512 KiB. It queries a
   * bounded newest window, then deletes everything older than the first kept
   * user message. A failure is logged by the caller and never blocks an answer.
   */
  async trimChatMessages(
    userId: string,
    conversationId: string,
    generation: number,
    maxMessages = 300,
    maxBytes = 512 * 1024,
  ): Promise<number> {
    const rows = await this.requestJson<AiChatTrimRow[]>(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&conversation_id=eq.${encodeURIComponent(conversationId)}`
      + `&generation=eq.${encodeURIComponent(String(generation))}`
      + '&select=id,seq,role,content&order=seq.desc&limit=500',
    )
    const cutoff = chatTrimCutoff(rows, maxMessages, maxBytes)
    if (cutoff === null) return 0
    const response = await this.request(
      `ai_chat_messages?user_id=eq.${encodeURIComponent(userId)}`
      + `&conversation_id=eq.${encodeURIComponent(conversationId)}`
      + `&generation=eq.${encodeURIComponent(String(generation))}`
      + `&seq=lt.${encodeURIComponent(String(cutoff))}`,
      { method: 'DELETE' },
    )
    if (!response.ok) throw new HttpError(response.status, 'ai_chat_trim_failed', 'AI 会话裁剪失败')
    return cutoff
  }

  /** Bumps generation and deletes history atomically in one service-role RPC. */
  async clearChatConversation(userId: string): Promise<number | null> {
    const response = await this.request('rpc/clear_ai_chat_conversation', {
      method: 'POST',
      body: JSON.stringify({ p_user_id: userId }),
    })
    if (!response.ok) throw new HttpError(response.status, 'ai_chat_clear_failed', 'AI 会话清除失败')
    const value = await response.json() as unknown
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }
}
