import type { AiCurrency, AiModelPrice } from './types'
import { aiRequestJson, type AiApiOptions } from './apiClient'

export interface AiPriceCreateInput {
  providerConfigId: string
  model: string
  currency: 'CNY'
  inputPricePerMillion: number
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number
  effectiveFrom: string
  pricingVersion?: string
}

export interface AiPriceView extends AiModelPrice {
  currency: AiCurrency
}

export interface AiPriceUpdateInput {
  id: string
  inputPricePerMillion: number
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number
}

export async function listAiPrices(
  providerConfigId: string,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiPriceView[]> {
  const query = new URLSearchParams({ providerConfigId })
  const data = await aiRequestJson<{ prices: AiPriceView[] }>(`/pricing?${query.toString()}`, accessToken, options)
  return data.prices
}

export async function createAiPrice(
  input: AiPriceCreateInput,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiPriceView> {
  const data = await aiRequestJson<{ price: AiPriceView }>('/pricing', accessToken, options, {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return data.price
}

export async function updateAiPrice(
  input: AiPriceUpdateInput,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiPriceView> {
  const data = await aiRequestJson<{ price: AiPriceView }>('/pricing', accessToken, options, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return data.price
}
