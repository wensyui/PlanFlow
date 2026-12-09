import { HttpError } from '../http'
import type { AiAdminStore } from './store'
import type { AiModelPricingRow } from './types'
import type { AiModelPrice } from '../../../src/lib/ai/types'

export interface AiPricingUpdateInput {
  id?: unknown
  inputPricePerMillion?: unknown
  cachedInputPricePerMillion?: unknown
  outputPricePerMillion?: unknown
}

export interface AiPricingInput {
  providerConfigId?: unknown
  model?: unknown
  currency?: unknown
  inputPricePerMillion?: unknown
  cachedInputPricePerMillion?: unknown
  outputPricePerMillion?: unknown
  effectiveFrom?: unknown
  pricingVersion?: unknown
}

function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', `${label}格式无效`)
  const trimmed = value.trim()
  if (required && !trimmed) throw new HttpError(400, 'invalid_request', `${label}不能为空`)
  if (trimmed.length > max) throw new HttpError(400, 'invalid_request', `${label}过长`)
  return trimmed
}

function price(value: unknown, label: string, required = true): number | null {
  if (value === null || value === undefined || value === '') {
    if (required) throw new HttpError(400, 'invalid_request', `${label}不能为空`)
    return null
  }
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 0) throw new HttpError(400, 'invalid_request', `${label}必须是非负数`)
  return number
}

export function toPriceView(row: AiModelPricingRow): AiModelPrice {
  return {
    id: row.id,
    userId: row.user_id,
    providerConfigId: row.provider_config_id,
    model: row.model,
    currency: row.currency,
    inputPricePerMillion: row.input_price_per_million,
    cachedInputPricePerMillion: row.cached_input_price_per_million,
    outputPricePerMillion: row.output_price_per_million,
    fxRateToCny: row.fx_rate_to_cny,
    fxRateDate: row.fx_rate_date,
    pricingVersion: row.pricing_version,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    createdAt: row.created_at,
  }
}

export async function listPricing(userId: string, providerConfigId: string, store: AiAdminStore): Promise<AiModelPrice[]> {
  const config = await store.getProviderConfig(userId, providerConfigId)
  if (!config) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  const rows = await store.listPricing(userId, providerConfigId)
  return rows.map(toPriceView)
}

export async function createPricing(userId: string, input: AiPricingInput, store: AiAdminStore): Promise<AiModelPrice> {
  const providerConfigId = text(input.providerConfigId, 'Provider 配置', 80)
  const model = text(input.model, '模型', 200)
  const currency = text(input.currency ?? 'CNY', '币种', 10) as 'CNY' | 'USD'
  if (currency !== 'CNY') throw new HttpError(400, 'invalid_request', 'A2 仅支持 CNY 价格')
  const inputPrice = price(input.inputPricePerMillion, '输入单价') as number
  const cachedPrice = price(input.cachedInputPricePerMillion, '缓存输入单价', false)
  const outputPrice = price(input.outputPricePerMillion, '输出单价') as number
  const effectiveFrom = text(input.effectiveFrom, '生效时间', 40)
  const effectiveDate = new Date(effectiveFrom)
  if (Number.isNaN(effectiveDate.getTime())) throw new HttpError(400, 'invalid_request', '生效时间格式无效')

  const config = await store.getProviderConfig(userId, providerConfigId)
  if (!config) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')

  const existing = await store.listPricing(userId, providerConfigId)
  const active = existing.find(item => item.model === model && item.effective_to === null)
  if (active) {
    const activeFrom = Date.parse(active.effective_from)
    if (Number.isFinite(activeFrom) && effectiveDate.getTime() <= activeFrom) {
      throw new HttpError(409, 'ai_pricing_overlap', '新价格生效时间必须晚于当前价格版本')
    }
    await store.closeActivePricing(userId, providerConfigId, model, effectiveDate.toISOString())
  }

  const version = typeof input.pricingVersion === 'string' && input.pricingVersion.trim()
    ? text(input.pricingVersion, '价格版本', 80)
    : `v_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`

  try {
    const row = await store.insertPricing({
      user_id: userId,
      provider_config_id: providerConfigId,
      model,
      currency: 'CNY',
      input_price_per_million: inputPrice,
      cached_input_price_per_million: cachedPrice,
      output_price_per_million: outputPrice,
      fx_rate_to_cny: 1,
      fx_rate_date: effectiveDate.toISOString().slice(0, 10),
      pricing_version: version,
      effective_from: effectiveDate.toISOString(),
    })
    return toPriceView(row)
  } catch (error) {
    if (active) await store.reopenPricing(userId, active.id).catch(() => undefined)
    throw error
  }
}

/** Edits the current price row in place. Historical rows and usage snapshots stay unchanged. */
export async function updatePricing(userId: string, input: AiPricingUpdateInput, store: AiAdminStore): Promise<AiModelPrice> {
  const id = text(input.id, '价格 ID', 80)
  const inputPrice = price(input.inputPricePerMillion, '输入单价') as number
  const cachedPrice = price(input.cachedInputPricePerMillion, '缓存输入单价', false)
  const outputPrice = price(input.outputPricePerMillion, '输出单价') as number

  const existing = await store.getPricingById(userId, id)
  if (!existing) throw new HttpError(404, 'ai_pricing_not_found', '价格记录不存在')
  if (existing.effective_to !== null) {
    throw new HttpError(409, 'ai_pricing_history_readonly', '历史价格不可编辑')
  }
  const row = await store.updatePricing(userId, id, {
    input_price_per_million: inputPrice,
    cached_input_price_per_million: cachedPrice,
    output_price_per_million: outputPrice,
  })
  return toPriceView(row)
}
