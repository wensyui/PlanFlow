import type { AiFeature, AiUsageEvent, AiUsageOverview, AiUsageStatus } from './types'
import { aiRequestJson, type AiApiOptions } from './apiClient'

export interface AiUsageEventFilters {
  providerConfigId?: string
  model?: string
  feature?: AiFeature | ''
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface AiUsageEventList {
  events: AiUsageEvent[]
  hasMore: boolean
}

export interface AiManualUsageInput {
  requestId?: string
  providerConfigId: string
  model: string
  feature: AiFeature
  status: AiUsageStatus
  occurredAt: string
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  latencyMs: number | null
  errorCode: string | null
}

export interface AiManualUsageResult {
  event: AiUsageEvent
  duplicate: boolean
}

export async function listAiUsageEvents(
  filters: AiUsageEventFilters,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiUsageEventList> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  }
  return await aiRequestJson<AiUsageEventList>(`/usage/events?${query.toString()}`, accessToken, options)
}

export async function getAiUsageOverview(
  timezone: string,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiUsageOverview> {
  const query = new URLSearchParams({ timezone })
  return await aiRequestJson<AiUsageOverview>(`/usage/overview?${query.toString()}`, accessToken, options)
}

export async function voidManualAiUsage(
  id: string,
  reason: string,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<{ event: AiUsageEvent }> {
  return await aiRequestJson<{ event: AiUsageEvent }>(`/usage/void`, accessToken, options, {
    method: 'POST',
    body: JSON.stringify({ id, reason }),
  })
}

export async function createManualAiUsage(
  input: AiManualUsageInput,
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiManualUsageResult> {
  return await aiRequestJson<AiManualUsageResult>('/usage/manual', accessToken, options, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}
