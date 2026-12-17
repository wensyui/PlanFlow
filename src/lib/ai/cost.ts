import type { AiCostStatus } from './types'

export interface AiPriceForCost {
  inputPricePerMillion: number
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number
}

export interface AiTokenUsage {
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens?: number | null
}

export interface AiCostResult {
  inputCostCny: number | null
  cachedInputCostCny: number | null
  outputCostCny: number | null
  totalCostCny: number | null
  costStatus: AiCostStatus
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

// Store prices in 1e-8 yuan per million. Round the combined charge once
// to the 12 decimal places retained by the event and daily tables.
function perMillion(tokens:number,price:number):bigint {
  return BigInt(tokens)*BigInt(Math.round(price*1e8))
}

function yuan(units:bigint):number {
  return Number((units+50n)/100n)/1e12
}

/**
 * Cost is a snapshot estimate, never a provider invoice. Missing price or a
 * required token count is represented as unknown, not as a zero cost.
 *
 * Every token category needed for the calculation must be known. A null cached
 * token count is unknown, not zero; a reported cached count without a cached
 * price is also unknown.
 */
export function computeAiCost(tokens: AiTokenUsage, price: AiPriceForCost | null): AiCostResult {
  if (!price) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  const { inputTokens, cachedInputTokens, outputTokens } = tokens
  if (!nonNegative(inputTokens) || !nonNegative(cachedInputTokens) || !nonNegative(outputTokens)
    || !nonNegative(price.inputPricePerMillion) || !nonNegative(price.outputPricePerMillion)) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  if (![inputTokens,cachedInputTokens,outputTokens].every(Number.isSafeInteger) || cachedInputTokens > inputTokens) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  if (cachedInputTokens > 0 && price.cachedInputPricePerMillion === null) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  const cached = cachedInputTokens
  const uncachedInput = inputTokens - cached
  const inputCostCny = perMillion(uncachedInput, price.inputPricePerMillion)
  const cachedInputCostCny = cached === 0
    ? 0n
    : perMillion(cached, price.cachedInputPricePerMillion as number)
  const outputCostCny = perMillion(outputTokens, price.outputPricePerMillion)
  return {
    inputCostCny: yuan(inputCostCny),
    cachedInputCostCny: yuan(cachedInputCostCny),
    outputCostCny: yuan(outputCostCny),
    totalCostCny: yuan(inputCostCny + cachedInputCostCny + outputCostCny),
    costStatus: 'estimated',
  }
}
