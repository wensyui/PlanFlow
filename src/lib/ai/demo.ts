import type { AiConfigView } from './configApi'
import type { AiUsageEvent, AiUsageOverview, AiUsagePeriodSummary } from './types'
import type { AiPriceView } from './pricingApi'

const DEMO_TIME = '2026-12-09T10:00:00.000Z'
const DEMO_DAY = '2026-12-09'

export const demoConfigs: AiConfigView[] = [
  {
    id: 'demo-deepseek', userId: 'demo', name: '演示 DeepSeek 兼容服务',
    protocol: 'openai_compatible', baseUrl: 'https://demo.deepseek.example/v1',
    defaultModelId: 'deepseek-chat', isDefault: true, enabled: true,
    lastTestStatus: 'ok', lastTestAt: DEMO_TIME, lastTestError: null, lastTestLatencyMs: 96,
    hasKey: true, keyLast4: 'demo', keyUpdatedAt: DEMO_TIME, createdAt: DEMO_TIME, updatedAt: DEMO_TIME,
  },
  {
    id: 'demo-openai', userId: 'demo', name: '演示 OpenAI 兼容服务',
    protocol: 'openai_compatible', baseUrl: 'https://demo.openai.example/v1',
    defaultModelId: 'demo-chat', isDefault: false, enabled: true,
    lastTestStatus: 'untested', lastTestAt: null, lastTestError: null, lastTestLatencyMs: null,
    hasKey: true, keyLast4: 'demo', keyUpdatedAt: DEMO_TIME, createdAt: DEMO_TIME, updatedAt: DEMO_TIME,
  },
]

function price(id: string, configId: string, model: string, input: number, output: number, cached: number | null, from: string, to: string | null): AiPriceView {
  return {
    id, userId: 'demo', providerConfigId: configId, model, currency: 'CNY',
    inputPricePerMillion: input, cachedInputPricePerMillion: cached, outputPricePerMillion: output,
    fxRateToCny: 1, fxRateDate: '2026-12-01', pricingVersion: `demo-${id}`,
    effectiveFrom: from, effectiveTo: to, createdAt: DEMO_TIME,
  }
}

export const demoPrices: AiPriceView[] = [
  price('demo-price-chat', 'demo-deepseek', 'deepseek-chat', 0.5, 2, 0.1, '2026-12-01T00:00:00.000Z', null),
  price('demo-price-chat-old', 'demo-deepseek', 'deepseek-chat', 0.4, 1.8, null, '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
  price('demo-price-reasoner', 'demo-deepseek', 'deepseek-reasoner', 0.8, 3.2, 0.2, '2026-12-01T00:00:00.000Z', null),
  price('demo-price-openai', 'demo-openai', 'demo-chat', 1, 4, null, '2026-12-05T00:00:00.000Z', null),
]

function event(input: {
  id: string; requestId: string; configId: string; providerName: string; model: string;
  feature: AiUsageEvent['feature']; status: AiUsageEvent['status']; inputTokens: number | null;
  cached: number | null; outputTokens: number | null; cost: number | null; source: AiUsageEvent['usageSource'];
  occurredAt: string; latency: number | null;
}): AiUsageEvent {
  const total = input.inputTokens !== null && input.outputTokens !== null ? input.inputTokens + input.outputTokens : null
  return {
    id: input.id, userId: 'demo', requestId: input.requestId, providerConfigId: input.configId,
    providerKey: 'openai_compatible', providerName: input.providerName,
    protocol: 'openai_compatible', model: input.model, feature: input.feature, status: input.status,
    inputTokens: input.inputTokens, cachedInputTokens: input.cached, outputTokens: input.outputTokens,
    totalTokens: total, usageSource: input.source,
    pricingId: input.cost === null ? null : 'demo-price-chat', pricingVersion: input.cost === null ? null : 'demo-price-chat',
    priceCurrency: input.cost === null ? null : 'CNY',
    inputPricePerMillion: input.cost === null ? null : 0.5,
    cachedInputPricePerMillion: input.cost === null ? null : 0.1,
    outputPricePerMillion: input.cost === null ? null : 2,
    fxRateToCny: input.cost === null ? null : 1,
    inputCostCny: input.cost, cachedInputCostCny: input.cost === null ? null : 0,
    outputCostCny: input.cost === null ? null : 0, totalCostCny: input.cost,
    costStatus: input.cost === null ? 'unknown' : 'estimated',
    latencyMs: input.latency, errorCode: null, occurredAt: input.occurredAt, createdAt: DEMO_TIME,
  }
}

export const demoEvents: AiUsageEvent[] = [
  event({ id: 'demo-event-1', requestId: '00000000-0000-4000-8000-000000000001', configId: 'demo-deepseek', providerName: '演示 DeepSeek 兼容服务', model: 'deepseek-chat', feature: 'query', status: 'success', inputTokens: 1840, cached: 320, outputTokens: 420, cost: 0.00116, source: 'provider', occurredAt: DEMO_TIME, latency: 96 }),
  event({ id: 'demo-event-2', requestId: '00000000-0000-4000-8000-000000000002', configId: 'demo-deepseek', providerName: '演示 DeepSeek 兼容服务', model: 'deepseek-reasoner', feature: 'risk', status: 'success', inputTokens: 920, cached: 0, outputTokens: 280, cost: 0.00136, source: 'manual', occurredAt: '2026-12-09T08:20:00.000Z', latency: null }),
  event({ id: 'demo-event-3', requestId: '00000000-0000-4000-8000-000000000003', configId: 'demo-openai', providerName: '演示 OpenAI 兼容服务', model: 'demo-chat', feature: 'review', status: 'timeout', inputTokens: null, cached: null, outputTokens: null, cost: null, source: 'unknown', occurredAt: '2026-12-08T15:10:00.000Z', latency: 15000 }),
  event({ id: 'demo-event-4', requestId: '00000000-0000-4000-8000-000000000004', configId: 'demo-deepseek', providerName: '演示 DeepSeek 兼容服务', model: 'deepseek-chat', feature: 'breakdown', status: 'success', inputTokens: 2140, cached: 180, outputTokens: 630, cost: 0.00166, source: 'provider', occurredAt: '2026-12-07T09:30:00.000Z', latency: 118 }),
  event({ id: 'demo-event-5', requestId: '00000000-0000-4000-8000-000000000005', configId: 'demo-openai', providerName: '演示 OpenAI 兼容服务', model: 'demo-chat', feature: 'query', status: 'success', inputTokens: 760, cached: 0, outputTokens: 180, cost: 0.00148, source: 'manual', occurredAt: '2026-12-05T11:00:00.000Z', latency: null }),
  event({ id: 'demo-event-6', requestId: '00000000-0000-4000-8000-000000000006', configId: 'demo-deepseek', providerName: '演示 DeepSeek 兼容服务', model: 'deepseek-chat', feature: 'daily-plan', status: 'invalid_output', inputTokens: 1400, cached: 0, outputTokens: 240, cost: 0.00118, source: 'estimated', occurredAt: '2026-12-03T07:45:00.000Z', latency: 210 }),
]

function summary(values: { requests: number; tokens: number; cost: number; unknownUsage?: number; unknownCost?: number }): AiUsagePeriodSummary {
  return {
    from: DEMO_DAY, to: DEMO_DAY, requests: values.requests, inputTokens: values.tokens,
    cachedInputTokens: 0, outputTokens: 0, totalTokens: values.tokens, knownCostCny: values.cost,
    unknownUsageCount: values.unknownUsage ?? 0, unknownCostCount: values.unknownCost ?? 0,
  }
}

export const demoOverview: AiUsageOverview = {
  timezone: 'Asia/Shanghai', generatedAt: DEMO_TIME,
  periods: {
    today: summary({ requests: 2, tokens: 3510, cost: 0.00252 }),
    week: summary({ requests: 4, tokens: 7330, cost: 0.00566, unknownUsage: 1, unknownCost: 1 }),
    month: summary({ requests: 6, tokens: 8260, cost: 0.00688, unknownUsage: 1, unknownCost: 1 }),
    all: summary({ requests: 6, tokens: 8260, cost: 0.00688, unknownUsage: 1, unknownCost: 1 }),
  },
  trend: Array.from({ length: 30 }, (_, index) => {
    const day = index + 1
    const active = [1, 2, 4, 6, 8, 9].includes(day)
    return {
      date: `2026-12-${String(day).padStart(2, '0')}`,
      requests: active ? 1 : 0,
      totalTokens: active ? 1200 : 0,
      knownCostCny: active ? 0.0011 : 0,
      unknownCostCount: day === 8 ? 1 : 0,
    }
  }),
  breakdown: {
    provider: [
      { key: 'demo-deepseek', label: '演示 DeepSeek 兼容服务', requests: 4, totalTokens: 6750, knownCostCny: 0.00536, unknownCostCount: 0 },
      { key: 'demo-openai', label: '演示 OpenAI 兼容服务', requests: 2, totalTokens: 940, knownCostCny: 0.00148, unknownCostCount: 1 },
    ],
    model: [
      { key: 'deepseek-chat', label: 'deepseek-chat', requests: 3, totalTokens: 5380, knownCostCny: 0.004, unknownCostCount: 0 },
      { key: 'deepseek-reasoner', label: 'deepseek-reasoner', requests: 1, totalTokens: 1200, knownCostCny: 0.00136, unknownCostCount: 0 },
      { key: 'demo-chat', label: 'demo-chat', requests: 2, totalTokens: 940, knownCostCny: 0.00148, unknownCostCount: 1 },
    ],
    feature: [
      { key: 'query', label: 'query', requests: 2, totalTokens: 2600, knownCostCny: 0.00264, unknownCostCount: 0 },
      { key: 'risk', label: 'risk', requests: 1, totalTokens: 1200, knownCostCny: 0.00136, unknownCostCount: 0 },
      { key: 'review', label: 'review', requests: 1, totalTokens: 0, knownCostCny: 0, unknownCostCount: 1 },
    ],
  },
}
