export const AI_PROTOCOLS = ['openai_compatible', 'native_openai', 'native_anthropic'] as const
export type AiProtocol = typeof AI_PROTOCOLS[number]

export const AI_FEATURES = ['query', 'review', 'risk', 'breakdown', 'daily-plan', 'mutate', 'config_test'] as const
export type AiFeature = typeof AI_FEATURES[number]

/**
 * Features that have a real automatic producer today. Historical values stay
 * accepted by AI_FEATURES so old usage rows and receipts remain readable.
 */
export const AI_USAGE_FEATURES = ['query', 'mutate'] as const
export type AiUsageFeature = typeof AI_USAGE_FEATURES[number]

export const AI_USAGE_STATUSES = ['success', 'invalid_output', 'provider_error', 'timeout'] as const
export type AiUsageStatus = typeof AI_USAGE_STATUSES[number]

export const AI_USAGE_SOURCES = ['provider', 'estimated', 'unknown', 'manual'] as const
export type AiUsageSource = typeof AI_USAGE_SOURCES[number]

export const AI_COST_STATUSES = ['estimated', 'unknown'] as const
export type AiCostStatus = typeof AI_COST_STATUSES[number]

export const AI_ROLLUP_STATUSES = ['running', 'completed', 'failed', 'cleaned'] as const
export type AiRollupStatus = typeof AI_ROLLUP_STATUSES[number]

export const AI_TEST_STATUSES = ['untested', 'ok', 'failed'] as const
export type AiTestStatus = typeof AI_TEST_STATUSES[number]

export const AI_CURRENCIES = ['CNY', 'USD'] as const
export type AiCurrency = typeof AI_CURRENCIES[number]

export interface AiProviderConfigSummary {
  id: string
  userId: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  defaultModelId: string
  isDefault: boolean
  enabled: boolean
  lastTestStatus: AiTestStatus
  lastTestAt: string | null
  lastTestError: string | null
  lastTestLatencyMs: number | null
  keyLast4: string
  keyUpdatedAt: string
  createdAt: string
  updatedAt: string
}

export interface AiModelPrice {
  id: string
  userId: string
  providerConfigId: string
  model: string
  currency: AiCurrency
  inputPricePerMillion: number
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number
  fxRateToCny: number
  fxRateDate: string | null
  pricingVersion: string
  effectiveFrom: string
  effectiveTo: string | null
  createdAt: string
}

export interface AiUsageEvent {
  id: string
  userId: string
  requestId: string
  providerConfigId: string | null
  providerKey: string
  providerName: string
  protocol: AiProtocol
  model: string
  feature: AiFeature
  status: AiUsageStatus
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  usageSource: AiUsageSource
  pricingId: string | null
  pricingVersion: string | null
  priceCurrency: AiCurrency | null
  inputPricePerMillion: number | null
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number | null
  fxRateToCny: number | null
  inputCostCny: number | null
  cachedInputCostCny: number | null
  outputCostCny: number | null
  totalCostCny: number | null
  costStatus: AiCostStatus
  latencyMs: number | null
  errorCode: string | null
  occurredAt: string
  createdAt: string
  voidedAt?: string | null
  voidedReason?: string | null
}

export interface AiUsageDaily {
  userId: string
  usageDate: string
  providerKey: string
  providerConfigId: string | null
  providerName: string
  model: string
  feature: AiFeature
  requests: number
  failedRequests: number
  invalidOutputRequests: number
  unknownUsageRequests: number
  estimatedUsageRequests: number
  unknownCostRequests: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  totalTokens: number
  knownCostCny: number
  manualUsageRequests: number
  generatedAt: string
}

export interface AiUsageRollupDay {
  usageDate: string
  status: AiRollupStatus
  attempts: number
  sourceEvents: number
  aggregatedRows: number
  cleanedEvents: number
  lastError: string | null
  startedAt: string | null
  completedAt: string | null
  cleanedAt: string | null
}

export interface AiUsagePeriodSummary {
  from: string | null
  to: string | null
  requests: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  totalTokens: number
  knownCostCny: number
  unknownUsageCount: number
  unknownCostCount: number
}

export interface AiUsageBreakdownRow {
  key: string
  label: string
  requests: number
  totalTokens: number
  knownCostCny: number
  unknownCostCount: number
}

export interface AiUsageTrendDay {
  date: string
  requests: number
  totalTokens: number
  knownCostCny: number
  unknownCostCount: number
}

export interface AiUsageOverview {
  timezone: string
  generatedAt: string
  periods: {
    today: AiUsagePeriodSummary
    week: AiUsagePeriodSummary
    month: AiUsagePeriodSummary
    all: AiUsagePeriodSummary
  }
  trend: AiUsageTrendDay[]
  breakdown: {
    provider: AiUsageBreakdownRow[]
    model: AiUsageBreakdownRow[]
    feature: AiUsageBreakdownRow[]
  }
  statsLimited?: boolean
  statsLimit?: number
}
