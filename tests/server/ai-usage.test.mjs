import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-usage-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'cost.ts'),
    path.join(root, 'src', 'lib', 'ai', 'retention.ts'),
    path.join(root, 'src', 'lib', 'ai', 'usagePeriods.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'crypto.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'ssrf.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'store.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'pricingService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'usageService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'maintenanceService.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--lib', 'ES2022,DOM,DOM.Iterable',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { computeAiCost } = require(path.join(outDir, 'src', 'lib', 'ai', 'cost.js'))
  const { aiUsagePeriods, localDateKey, recentLocalDateKeys } = require(path.join(outDir, 'src', 'lib', 'ai', 'usagePeriods.js'))
  const { createManualUsage, deleteManualUsage, listUsageEvents, usageOverview, voidManualUsage } = require(path.join(outDir, 'functions', '_lib', 'ai', 'usageService.js'))
  const { rollupUtcDay, cleanupUtcDay } = require(path.join(outDir, 'functions', '_lib', 'ai', 'maintenanceService.js'))
  const { createPricing, listPricing, updatePricing } = require(path.join(outDir, 'functions', '_lib', 'ai', 'pricingService.js'))

  const userId = '11111111-1111-4111-8111-111111111111'
  const config = {
    id: 'cfg-1', user_id: userId, name: 'Test', protocol: 'openai_compatible',
    base_url: 'https://api.example.com/v1', default_model_id: 'model-a', is_default: true,
    enabled: true, last_test_status: 'untested', last_test_at: null, last_test_error: null,
    last_test_latency_ms: null, api_key_ciphertext: 'cipher', api_key_iv: 'iv',
    api_key_version: 'v1', api_key_last4: '1234', key_updated_at: new Date().toISOString(),
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
  const now = new Date('2026-12-09T12:00:00.000Z')

  class MockStore {
    constructor() {
      this.events = []
      this.prices = []
      this.daily = []
      this.rollups = new Map()
      this.closed = []
      this.reopened = []
      this.failInsert = false
      this.dailyReads = 0
    }
    async getProviderConfig(id, configId) {
      return id === userId && configId === config.id ? config : null
    }
    async getActivePricing(id, configId, model, at) {
      return this.prices.find(row => row.user_id === id && row.provider_config_id === configId && row.model === model
        && row.effective_from <= at && (row.effective_to === null || row.effective_to > at)) || null
    }
    async listPricing(id, configId) {
      return this.prices.filter(row => row.user_id === id && row.provider_config_id === configId)
    }
    async insertPricing(input) {
      if (this.failInsert) throw new Error('insert failed')
      const row = { id: `price-${this.prices.length + 1}`, created_at: now.toISOString(), effective_to: null, ...input }
      this.prices.push(row)
      return row
    }
    async getPricingById(id, pricingId) {
      return this.prices.find(row => row.user_id === id && row.id === pricingId) || null
    }
    async updatePricing(id, pricingId, patch) {
      const row = this.prices.find(item => item.user_id === id && item.id === pricingId && item.effective_to === null)
      if (!row) {
        const error = new Error('not active')
        error.status = 409
        throw error
      }
      Object.assign(row, patch)
      return row
    }
    async closeActivePricing(id, configId, model, effectiveTo) {
      const active = this.prices.find(row => row.user_id === id && row.provider_config_id === configId && row.model === model && row.effective_to === null)
      if (active) active.effective_to = effectiveTo
      this.closed.push({ id, configId, model, effectiveTo })
    }
    async reopenPricing(id, pricingId) {
      const row = this.prices.find(item => item.id === pricingId)
      if (row) row.effective_to = null
      this.reopened.push({ id, pricingId })
    }
    async insertUsageEvent(input) {
      if (this.events.some(row => row.request_id === input.request_id)) return null
      const row = { id: `event-${this.events.length + 1}`, created_at: now.toISOString(), ...input }
      this.events.push(row)
      return row
    }
    async getUsageEventByRequestId(id, requestId) {
      return this.events.find(row => row.user_id === id && row.request_id === requestId) || null
    }
    async getUsageEventById(id, eventId) {
      return this.events.find(row => row.user_id === id && row.id === eventId) || null
    }
    async voidUsageEvent(id, eventId, reason) {
      const row = this.events.find(item => item.user_id === id && item.id === eventId && !item.voided_at)
      if (!row) return null
      row.voided_at = now.toISOString(); row.voided_reason = reason
      return row
    }
    async deleteUsageEvent(id, eventId) {
      const row = this.events.find(item => item.user_id === id && item.id === eventId && item.usage_source === 'manual')
      if (!row) return false
      this.events = this.events.filter(item => !(item.user_id === id && item.id === eventId))
      return true
    }
    async listUsageEvents(id, query) {
      let rows = this.events.filter(row => row.user_id === id && !row.voided_at)
      if (query.from) rows = rows.filter(row => row.occurred_at >= query.from)
      if (query.to) rows = rows.filter(row => row.occurred_at < query.to)
      return rows.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(query.offset || 0, (query.offset || 0) + (query.limit || 100))
    }
    async listUsageDaily(id, before) {
      this.dailyReads += 1
      return this.daily.filter(row => row.user_id === id && (!before || row.usage_date < before))
    }
    async listUsageEventsForUtcDay(day, limit = 500, offset = 0) {
      return this.events.filter(row => !row.voided_at && row.occurred_at.slice(0, 10) === day).slice(offset, offset + limit)
    }
    async replaceUsageDaily(day, rows) {
      this.daily = this.daily.filter(row => row.usage_date !== day).concat(rows)
    }
    async countUsageEventsForUtcDay(day) {
      return this.events.filter(row => !row.voided_at && row.occurred_at.slice(0, 10) === day).length
    }
    async deleteUsageEventsForUtcDay(day) {
      this.events = this.events.filter(row => row.occurred_at.slice(0, 10) !== day)
    }
    async getRollupDay(day) {
      return this.rollups.get(day) || null
    }
    async upsertRollupDay(input) {
      const current = this.rollups.get(input.usage_date) || { usage_date: input.usage_date, attempts: 0, source_events: 0, aggregated_rows: 0, cleaned_events: 0, last_error: null, started_at: null, completed_at: null, cleaned_at: null }
      const next = { ...current, ...input }
      this.rollups.set(input.usage_date, next)
      return next
    }
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('cost calculation separates cached and unknown values', () => {
    const result = computeAiCost({ inputTokens: 1000, cachedInputTokens: 200, outputTokens: 300, totalTokens: 1300 }, {
      inputPricePerMillion: 10, cachedInputPricePerMillion: 1, outputPricePerMillion: 20,
    })
    assert.equal(result.costStatus, 'estimated')
    assert.equal(result.inputCostCny, 0.008)
    assert.equal(result.cachedInputCostCny, 0.0002)
    assert.equal(result.outputCostCny, 0.006)
    assert.equal(result.totalCostCny, 0.0142)
    assert.equal(computeAiCost({ inputTokens: null, cachedInputTokens: 0, outputTokens: 1 }, {
      inputPricePerMillion: 1, cachedInputPricePerMillion: null, outputPricePerMillion: 1,
    }).costStatus, 'unknown')
    assert.equal(computeAiCost({ inputTokens: 10, cachedInputTokens: 2, outputTokens: 1 }, {
      inputPricePerMillion: 1, cachedInputPricePerMillion: null, outputPricePerMillion: 1,
    }).costStatus, 'unknown')
    assert.equal(computeAiCost({ inputTokens: 10, cachedInputTokens: null, outputTokens: 1 }, {
      inputPricePerMillion: 1, cachedInputPricePerMillion: null, outputPricePerMillion: 1,
    }).costStatus, 'unknown')
    assert.equal(computeAiCost({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 1 }, null).costStatus, 'unknown')
  })

  test('timezone periods use local boundaries', () => {
    const local = localDateKey('2026-12-09T00:30:00.000Z', 'Asia/Shanghai')
    assert.equal(local, '2026-12-09')
    const periods = aiUsagePeriods(now, 'Asia/Shanghai')
    assert.equal(periods.today.localFrom, '2026-12-09')
    assert.equal(periods.today.localTo, '2026-12-09')
    assert.equal(periods.today.from, '2026-12-08T16:00:00.000Z')
    assert.equal(periods.today.to, '2026-12-09T16:00:00.000Z')
    assert.equal(periods.week.localFrom, '2026-12-07')
    assert.equal(periods.month.localFrom, '2026-12-01')
    assert.equal(recentLocalDateKeys(now, 'Asia/Shanghai', 3).at(-1), '2026-12-09')
  })

  test('pricing versions close the previous active row and reject overlap', async () => {
    const store = new MockStore()
    const first = await createPricing(userId, {
      providerConfigId: config.id, model: 'model-a', currency: 'CNY',
      inputPricePerMillion: 1, cachedInputPricePerMillion: null, outputPricePerMillion: 2,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, store)
    assert.equal(first.currency, 'CNY')
    assert.equal((await listPricing(userId, config.id, store)).length, 1)
    await assert.rejects(() => createPricing(userId, {
      providerConfigId: config.id, model: 'model-a', currency: 'CNY',
      inputPricePerMillion: 2, cachedInputPricePerMillion: null, outputPricePerMillion: 3,
      effectiveFrom: '2026-11-30T00:00:00.000Z',
    }, store), error => error.status === 409)
    const second = await createPricing(userId, {
      providerConfigId: config.id, model: 'model-a', currency: 'CNY',
      inputPricePerMillion: 2, cachedInputPricePerMillion: 1, outputPricePerMillion: 3,
      effectiveFrom: '2026-12-08T00:00:00.000Z',
    }, store)
    assert.equal(second.effectiveFrom, '2026-12-08T00:00:00.000Z')
    assert.equal(store.prices[0].effective_to, '2026-12-08T00:00:00.000Z')
    assert.equal(store.prices[1].effective_to, null)
  })

  test('manual usage is UUID-idempotent, timestamped and source-marked', async () => {
    const store = new MockStore()
    store.prices.push({
      id: 'price-1', user_id: userId, provider_config_id: config.id, model: 'model-a',
      input_price_per_million: 10, cached_input_price_per_million: 1, output_price_per_million: 20,
      fx_rate_to_cny: 1, pricing_version: 'v1', effective_from: '2026-12-01T00:00:00.000Z',
      effective_to: null, currency: 'CNY', fx_rate_date: null, created_at: now.toISOString(),
    })
    const input = {
      providerConfigId: config.id, model: 'model-a', feature: 'query', status: 'success',
      occurredAt: now.toISOString(), inputTokens: 100, cachedInputTokens: 0, outputTokens: 20,
      latencyMs: 100, requestId: '11111111-1111-4111-8111-111111111112',
    }
    const first = await createManualUsage(userId, input, store, now)
    assert.equal(first.duplicate, false)
    assert.equal(first.event.usageSource, 'manual')
    assert.equal(first.event.costStatus, 'estimated')
    assert.equal(first.event.totalCostCny, 0.0014)
    const second = await createManualUsage(userId, input, store, now)
    assert.equal(second.duplicate, true)
    assert.equal(store.events.length, 1)
    assert.equal(store.events[0].provider_name, 'Test')
    assert.equal(store.events[0].usage_source, 'manual')
    assert.equal(store.events[0].api_key_ciphertext, undefined)
  })

  test('manual usage only accepts features with a real automatic producer', async () => {
    const store = new MockStore()
    await assert.rejects(
      () => createManualUsage(userId, {
        providerConfigId: config.id, model: 'model-a', feature: 'breakdown', status: 'success',
        occurredAt: now.toISOString(), inputTokens: 10, cachedInputTokens: 0, outputTokens: 5,
      }, store, now),
      error => error.status === 400 && error.code === 'invalid_request',
    )
    const current = await createManualUsage(userId, {
      providerConfigId: config.id, model: 'model-a', feature: 'mutate', status: 'success',
      occurredAt: now.toISOString(), inputTokens: 10, cachedInputTokens: 0, outputTokens: 5,
    }, store, now)
    assert.equal(current.event.feature, 'mutate')
  })

  test('manual records are voided instead of edited or deleted', async () => {
    const store = new MockStore()
    const created = await createManualUsage(userId, {
      providerConfigId: config.id, model: 'model-a', feature: 'query', status: 'success',
      occurredAt: now.toISOString(), inputTokens: 10, cachedInputTokens: 0, outputTokens: 5,
    }, store, now)
    const voided = await voidManualUsage(userId, created.event.id, '重复补记', store)
    assert.equal(voided.voidedAt !== null, true)
    assert.equal(store.events.length, 1)
    assert.equal(store.events[0].voided_reason, '重复补记')
    assert.equal((await listUsageEvents(userId, { limit: 10 }, store)).events.length, 0)
    const automatic = { ...store.events[0], id: 'auto-1', usage_source: 'provider', voided_at: null }
    store.events.push(automatic)
    await assert.rejects(() => voidManualUsage(userId, 'auto-1', 'x', store), error => error.status === 403)
  })

  test('unknown tokens and missing pricing remain unknown', async () => {
    const store = new MockStore()
    const result = await createManualUsage(userId, {
      providerConfigId: config.id, model: 'model-a', feature: 'query', status: 'timeout',
      occurredAt: now.toISOString(), inputTokens: null, cachedInputTokens: null, outputTokens: null,
    }, store, now)
    assert.equal(result.event.usageSource, 'manual')
    assert.equal(result.event.costStatus, 'unknown')
    assert.equal(result.event.totalCostCny, null)
    assert.equal(result.event.totalTokens, null)
  })

  test('overview reads raw events only and ignores daily aggregates', async () => {
    const store = new MockStore()
    store.events.push({
      id: 'event-1', user_id: userId, request_id: '11111111-1111-4111-8111-111111111113',
      provider_config_id: config.id, provider_key: 'openai_compatible', provider_name: 'Test',
      protocol: 'openai_compatible', model: 'model-a', feature: 'query', status: 'success',
      input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, total_tokens: 15,
      usage_source: 'manual', pricing_id: null, pricing_version: null, price_currency: null,
      input_price_per_million: null, cached_input_price_per_million: null, output_price_per_million: null,
      fx_rate_to_cny: null, input_cost_cny: null, cached_input_cost_cny: null, output_cost_cny: null,
      total_cost_cny: null, cost_status: 'unknown', latency_ms: null, error_code: null,
      occurred_at: '2026-12-09T10:00:00.000Z', created_at: now.toISOString(),
    })
    store.daily.push({
      user_id: userId, usage_date: '2026-06-01', provider_key: 'openai_compatible',
      provider_config_id: null, provider_name: 'Old', model: 'old-model', feature: 'query',
      requests: 3, failed_requests: 0, invalid_output_requests: 0, unknown_usage_requests: 1,
      estimated_usage_requests: 0, manual_usage_requests: 1, unknown_cost_requests: 1,
      input_tokens: 30, cached_input_tokens: 0, output_tokens: 10, total_tokens: 40,
      known_cost_cny: 0.001, generated_at: now.toISOString(),
    })
    const events = await listUsageEvents(userId, { limit: 10 }, store)
    assert.equal(events.events.length, 1)
    const overview = await usageOverview(userId, 'Asia/Shanghai', store, now)
    assert.equal(overview.periods.today.requests, 1)
    assert.equal(overview.periods.all.requests, 1)
    assert.equal(overview.periods.all.unknownUsageCount, 0)
    assert.equal(overview.periods.all.knownCostCny, 0)
    assert.equal(overview.breakdown.provider.some(row => row.key === 'openai_compatible'), true)
    assert.equal(overview.breakdown.provider.length, 1)
    assert.equal(overview.trend.length, 30)
    assert.equal(store.dailyReads, 0)
    assert.equal(overview.statsLimited, false)
  })

  test('manual records can be truly deleted while automatic records are immutable', async () => {
    const store = new MockStore()
    const created = await createManualUsage(userId, {
      providerConfigId: config.id, model: 'model-a', feature: 'query', status: 'success',
      occurredAt: now.toISOString(), inputTokens: 10, cachedInputTokens: 0, outputTokens: 5,
    }, store, now)
    assert.equal((await usageOverview(userId, 'Asia/Shanghai', store, now)).periods.all.requests, 1)
    const deleted = await deleteManualUsage(userId, created.event.id, store)
    assert.equal(deleted.id, created.event.id)
    assert.equal(store.events.length, 0)
    assert.equal((await usageOverview(userId, 'Asia/Shanghai', store, now)).periods.all.requests, 0)

    store.events.push({
      id: 'auto-1', user_id: userId, request_id: '11111111-1111-4111-8111-111111111115',
      provider_config_id: config.id, provider_key: 'openai_compatible', provider_name: 'Test',
      protocol: 'openai_compatible', model: 'model-a', feature: 'query', status: 'success',
      input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, total_tokens: 15,
      usage_source: 'provider', pricing_id: null, pricing_version: null, price_currency: null,
      input_price_per_million: null, cached_input_price_per_million: null, output_price_per_million: null,
      fx_rate_to_cny: null, input_cost_cny: null, cached_input_cost_cny: null, output_cost_cny: null,
      total_cost_cny: null, cost_status: 'unknown', latency_ms: null, error_code: null,
      occurred_at: now.toISOString(), created_at: now.toISOString(),
    })
    await assert.rejects(() => deleteManualUsage(userId, 'auto-1', store), error => error.status === 403)
    assert.equal(store.events.length, 1)
  })

  test('current price edit updates in place and leaves usage snapshots unchanged', async () => {
    const store = new MockStore()
    const first = await createPricing(userId, {
      providerConfigId: config.id, model: 'model-a', currency: 'CNY',
      inputPricePerMillion: 10, cachedInputPricePerMillion: 1, outputPricePerMillion: 20,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, store)
    const usage = await createManualUsage(userId, {
      providerConfigId: config.id, model: 'model-a', feature: 'query', status: 'success',
      occurredAt: now.toISOString(), inputTokens: 100, cachedInputTokens: 0, outputTokens: 20,
    }, store, now)
    assert.equal(usage.event.totalCostCny, 0.0014)

    const updated = await updatePricing(userId, {
      id: first.id, inputPricePerMillion: 30, cachedInputPricePerMillion: 2, outputPricePerMillion: 60,
    }, store)
    assert.equal(updated.inputPricePerMillion, 30)
    assert.equal(updated.cachedInputPricePerMillion, 2)
    assert.equal(updated.outputPricePerMillion, 60)
    assert.equal(store.prices.length, 1)
    assert.equal(store.events[0].total_cost_cny, 0.0014)
    assert.equal(store.events[0].input_price_per_million, 10)

    const second = await createPricing(userId, {
      providerConfigId: config.id, model: 'model-a', currency: 'CNY',
      inputPricePerMillion: 40, cachedInputPricePerMillion: null, outputPricePerMillion: 80,
      effectiveFrom: '2026-12-10T00:00:00.000Z',
    }, store)
    assert.equal(store.prices.length, 2)
    await assert.rejects(() => updatePricing(userId, {
      id: first.id, inputPricePerMillion: 50, cachedInputPricePerMillion: null, outputPricePerMillion: 90,
    }, store), error => error.status === 409)
    assert.equal(second.effectiveFrom, '2026-12-10T00:00:00.000Z')
  })

  test('overview stops at 20000 raw events and reports the limit', async () => {
    const store = new MockStore()
    for (let index = 0; index < 20_001; index += 1) {
      store.events.push({
        id: `event-${index}`, user_id: userId, request_id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
        provider_config_id: config.id, provider_key: 'openai_compatible', provider_name: 'Test',
        protocol: 'openai_compatible', model: 'model-a', feature: 'query', status: 'success',
        input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, total_tokens: 2,
        usage_source: 'manual', pricing_id: null, pricing_version: null, price_currency: null,
        input_price_per_million: null, cached_input_price_per_million: null, output_price_per_million: null,
        fx_rate_to_cny: null, input_cost_cny: null, cached_input_cost_cny: null, output_cost_cny: null,
        total_cost_cny: null, cost_status: 'unknown', latency_ms: null, error_code: null,
        occurred_at: '2026-12-09T10:00:00.000Z', created_at: now.toISOString(),
      })
    }
    const overview = await usageOverview(userId, 'Asia/Shanghai', store, now)
    assert.equal(overview.periods.all.requests, 20_000)
    assert.equal(overview.statsLimited, true)
    assert.equal(overview.statsLimit, 20_000)
    assert.equal(store.dailyReads, 0)
  })

  test('rollup and cleanup enforce retention and idempotent daily aggregation', async () => {
    const store = new MockStore()
    store.events.push({
      id: 'event-old', user_id: userId, request_id: '11111111-1111-4111-8111-111111111114',
      provider_config_id: config.id, provider_key: 'openai_compatible', provider_name: 'Test',
      protocol: 'openai_compatible', model: 'model-a', feature: 'query', status: 'success',
      input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, total_tokens: 15,
      usage_source: 'manual', pricing_id: null, pricing_version: null, price_currency: null,
      input_price_per_million: null, cached_input_price_per_million: null, output_price_per_million: null,
      fx_rate_to_cny: null, input_cost_cny: null, cached_input_cost_cny: null, output_cost_cny: null,
      total_cost_cny: null, cost_status: 'unknown', latency_ms: null, error_code: null,
      occurred_at: '2026-06-01T10:00:00.000Z', created_at: now.toISOString(),
    })
    const rolled = await rollupUtcDay(store, '2026-06-01', now)
    assert.equal(rolled.sourceEvents, 1)
    assert.equal(store.daily.length, 1)
    assert.equal(store.daily[0].manual_usage_requests, 1)
    assert.equal(store.daily[0].unknown_usage_requests, 0)
    await assert.rejects(() => cleanupUtcDay(store, '2026-12-01', now), error => error.status === 409)
    const cleaned = await cleanupUtcDay(store, '2026-06-01', now)
    assert.equal(cleaned.cleanedEvents, 1)
    assert.equal(store.events.length, 0)
    assert.equal(store.rollups.get('2026-06-01').status, 'cleaned')
    assert.equal(store.daily.length, 1)
  })

  test('A2 migration adds manual provenance and keeps rollback explicit', () => {
    const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261209_p1_ai_usage.sql'), 'utf8')
    const rollback = readFileSync(path.join(root, 'supabase', 'rollbacks', '20261209_p1_ai_usage_rollback.sql'), 'utf8')
    assert.match(migration, /manual/)
    assert.match(migration, /manual_usage_requests/)
    assert.match(rollback, /usage_source = 'estimated'/)
    assert.match(rollback, /manual_usage_requests/)
    assert.doesNotMatch(migration, /(create|alter|drop)\s+table[^;]*user_projects/i)
    assert.doesNotMatch(migration, /alter publication/i)
  })

  let failed = 0
  for (const [name, run] of tests) {
    try {
      await run()
      console.log(`PASS ${name}`)
    } catch (error) {
      failed += 1
      console.error(`FAIL ${name}`)
      console.error(error)
    }
  }
  if (failed > 0) {
    console.error(`${failed} test(s) failed`)
    process.exitCode = 1
  } else {
    console.log(`ALL ${tests.length} AI USAGE TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
