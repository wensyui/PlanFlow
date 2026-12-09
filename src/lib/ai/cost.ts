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
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function perMillion(tokens: number, pricePerMillion: number): number {
  return roundCost(tokens / 1_000_000 * pricePerMillion)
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
  if (cachedInputTokens > inputTokens) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  if (cachedInputTokens > 0 && price.cachedInputPricePerMillion === null) {
    return { inputCostCny: null, cachedInputCostCny: null, outputCostCny: null, totalCostCny: null, costStatus: 'unknown' }
  }
  const cached = cachedInputTokens
  const uncachedInput = inputTokens - cached
  const inputCostCny = perMillion(uncachedInput, price.inputPricePerMillion)
  const cachedInputCostCny = cached === 0
    ? 0
    : perMillion(cached, price.cachedInputPricePerMillion as number)
  const outputCostCny = perMillion(outputTokens, price.outputPricePerMillion)
  return {
    inputCostCny,
    cachedInputCostCny,
    outputCostCny,
    totalCostCny: roundCost(inputCostCny + cachedInputCostCny + outputCostCny),
    costStatus: 'estimated',
  }
}
