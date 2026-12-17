import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-config-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'crypto.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'ssrf.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'store.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'openai-compatible.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'registry.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'configService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'runtime.ts'),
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
  const { parseAiKeyring, decryptAiApiKey } = require(path.join(outDir, 'functions', '_lib', 'ai', 'crypto.js'))
  const { resolveAiProvider, supportedAiProtocols } = require(path.join(outDir, 'functions', '_lib', 'ai', 'providers', 'registry.js'))
  const { AIProviderError } = require(path.join(outDir, 'functions', '_lib', 'ai', 'providers', 'types.js'))
  const { AI_CHAT_ENABLED, aiAllowedPorts } = require(path.join(outDir, 'functions', '_lib', 'ai', 'runtime.js'))
  const { openAiCompatibleProvider } = require(path.join(outDir, 'functions', '_lib', 'ai', 'providers', 'openai-compatible.js'))
  const {
    createProviderConfig,
    deleteProviderConfig,
    getProviderConfig,
    listProviderConfigs,
    listProviderModels,
    setDefaultProviderConfig,
    testProviderConfig,
    updateProviderConfig,
  } = require(path.join(outDir, 'functions', '_lib', 'ai', 'configService.js'))
  const { HttpError } = require(path.join(outDir, 'functions', '_lib', 'http.js'))

  const keyring = parseAiKeyring(JSON.stringify({ v1: Buffer.alloc(32, 3).toString('base64') }), 'v1')
  const user1 = '11111111-1111-4111-8111-111111111111'
  const user2 = '22222222-2222-4222-8222-222222222222'

  class MockStore {
    constructor() {
      this.rows = new Map()
      this.now = '2026-12-08T10:00:00.000Z'
    }

    key(userId, id) { return `${userId}:${id}` }

    clone(row) { return JSON.parse(JSON.stringify(row)) }

    async listProviderConfigs(userId) {
      return [...this.rows.values()]
        .filter(row => row.user_id === userId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map(row => this.clone(row))
    }

    async getProviderConfig(userId, id) {
      const row = this.rows.get(this.key(userId, id))
      return row ? this.clone(row) : null
    }

    async getDefaultProviderConfig(userId) {
      const row = [...this.rows.values()].find(item => item.user_id === userId && item.is_default && item.enabled)
      return row ? this.clone(row) : null
    }

    async insertProviderConfig(input) {
      const row = {
        ...input,
        is_default: input.is_default ?? false,
        enabled: input.enabled ?? true,
        last_test_status: 'untested',
        last_test_at: null,
        last_test_error: null,
        last_test_latency_ms: null,
        created_at: this.now,
        updated_at: this.now,
      }
      this.rows.set(this.key(input.user_id, input.id), row)
      return this.clone(row)
    }

    async updateProviderConfig(userId, id, patch) {
      const key = this.key(userId, id)
      const current = this.rows.get(key)
      if (!current) throw new Error('missing row')
      const next = { ...current, ...patch, updated_at: this.now }
      this.rows.set(key, next)
      return this.clone(next)
    }

    async deleteProviderConfig(userId, id) {
      this.rows.delete(this.key(userId, id))
    }

    async clearDefaultProviderConfigs(userId) {
      for (const [key, row] of this.rows) {
        if (row.user_id === userId) this.rows.set(key, { ...row, is_default: false })
      }
    }
  }

  class MockProvider {
    constructor() {
      this.models = [{ id: 'model-b' }, { id: 'model-a' }]
      this.failModels = null
      this.listCalls = 0
      this.completeResult = null
    }

    async listModels() {
      this.listCalls += 1
      if (this.failModels) throw this.failModels
      return this.models
    }

    async complete() {
      if (!this.completeResult) throw new Error('not configured')
      return this.completeResult
    }
  }

  const makeDeps = (store, provider) => ({
    store,
    keyring,
    ssrf: { allowedPorts: [443] },
    timeoutMs: 1000,
    providerResolver: protocol => protocol === 'openai_compatible' ? provider : null,
    now: () => new Date('2026-12-08T10:01:00.000Z'),
  })

  const baseInput = {
    name: 'OpenAI 兼容服务',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.example.com/v1',
    defaultModelId: 'model-a',
    apiKey: 'sk-config-test-value',
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('registry exposes only OpenAI Compatible in A1-2', () => {
    assert.deepEqual(supportedAiProtocols(), ['openai_compatible'])
    assert.equal(resolveAiProvider('openai_compatible').protocol, 'openai_compatible')
    assert.equal(resolveAiProvider('native_openai'), null)
    assert.equal(resolveAiProvider('native_anthropic'), null)
    assert.equal(AI_CHAT_ENABLED, false)
    assert.deepEqual(aiAllowedPorts({}), [443])
    assert.deepEqual(aiAllowedPorts({ AI_ALLOWED_PORTS: '443,8443' }), [443, 8443])
  })

  test('OpenAI Compatible adapter parses tolerant model lists and chat usage', async () => {
    const calls = []
    const fetcher = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).endsWith('/models')) {
        return new Response(JSON.stringify({ models: ['model-b', { id: 'model-a', name: 'Model A' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({
        id: 'provider-request',
        model: 'model-a',
        choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 4,
          total_tokens: 14,
          prompt_cache_hit_tokens: 3,
        },
      }), { status: 200 })
    }
    const connection = {
      protocol: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-adapter-test',
      model: 'model-a',
      timeoutMs: 1000,
      resolver: async () => ['93.184.216.34'],
      fetcher,
    }
    const native = await openAiCompatibleProvider.complete({
      messages: [{ role: 'user', content: 'test' }], responseFormat: 'text',
      tools: [{ type: 'function', function: { name: 'query_tasks' } }], maxOutputTokens: 100, temperature: 0,
    }, { ...connection, fetcher: async (_, init) => {
      assert.equal(JSON.parse(init.body).tools[0].function.name, 'query_tasks')
      return new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [
        { type: 'function', function: { name: 'query_tasks', arguments: '{}' } },
      ] } }] }))
    } })
    assert.deepEqual(JSON.parse(native.text), { type: 'tools', calls: [{ name: 'query_tasks', args: {} }] })
    const models = await openAiCompatibleProvider.listModels(connection)
    assert.deepEqual(models.map(model => model.id), ['model-a', 'model-b'])
    const result = await openAiCompatibleProvider.complete({
      messages: [{ role: 'user', content: 'test' }],
      responseFormat: 'json',
      maxOutputTokens: 100,
      temperature: 0,
    }, connection)
    assert.equal(result.text, 'hello')
    assert.equal(result.finishReason, 'stop')
    assert.equal(result.providerRequestId, 'provider-request')
    assert.deepEqual(result.usage, {
      inputTokens: 10,
      cachedInputTokens: 3,
      outputTokens: 4,
      totalTokens: 14,
      source: 'provider',
    })
    const chatCall = calls.find(call => call.url.endsWith('/chat/completions'))
    assert.equal(JSON.parse(chatCall.init.body).response_format.type, 'json_object')
    assert.match(chatCall.init.headers.Authorization, /^Bearer sk-adapter-test$/)
  })

  test('OpenAI Compatible adapter maps auth, unsupported models and redirects', async () => {
    const connection = {
      protocol: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-adapter-test',
      model: 'model-a',
      timeoutMs: 1000,
      resolver: async () => ['93.184.216.34'],
    }
    await assert.rejects(
      () => openAiCompatibleProvider.listModels({ ...connection, fetcher: async () => new Response('', { status: 401 }) }),
      error => error instanceof AIProviderError && error.code === 'auth',
    )
    await assert.rejects(
      () => openAiCompatibleProvider.listModels({ ...connection, fetcher: async () => new Response('', { status: 404 }) }),
      error => error instanceof AIProviderError && error.code === 'unsupported_models',
    )
    await assert.rejects(
      () => openAiCompatibleProvider.listModels({ ...connection, fetcher: async () => new Response('', { status: 302, headers: { Location: 'https://evil.example' } }) }),
      error => error instanceof AIProviderError && error.code === 'ssrf_blocked',
    )
  })

  test('OpenAI Compatible adapter times out without leaking transport details', async () => {
    const connection = {
      protocol: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-timeout-test',
      model: 'model-a',
      timeoutMs: 1000,
      resolver: async () => ['93.184.216.34'],
      fetcher: async (_url, init) => await new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      }),
    }
    await assert.rejects(
      () => openAiCompatibleProvider.listModels(connection),
      error => error instanceof AIProviderError && error.code === 'timeout' && !/sk-timeout-test/.test(error.message),
    )
  })

  test('config CRUD isolates users, masks keys and encrypts at rest', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    const first = await createProviderConfig(user1, baseInput, deps)
    assert.equal(first.isDefault, true)
    assert.equal(first.hasKey, true)
    assert.equal(first.keyLast4, 'alue')
    assert.equal('api_key_ciphertext' in first, false)
    const stored = await store.getProviderConfig(user1, first.id)
    assert.notEqual(stored.api_key_ciphertext, baseInput.apiKey)
    assert.equal(await decryptAiApiKey({
      ciphertext: stored.api_key_ciphertext,
      iv: stored.api_key_iv,
      keyVersion: stored.api_key_version,
      last4: stored.api_key_last4,
    }, { userId: user1, configId: first.id, keyring }), baseInput.apiKey)

    const second = await createProviderConfig(user1, { ...baseInput, name: '第二服务', apiKey: 'sk-second-key' }, deps)
    assert.equal(second.isDefault, false)
    const user2Config = await createProviderConfig(user2, { ...baseInput, name: '其他用户' }, deps)
    assert.equal(user2Config.isDefault, true)

    assert.equal((await listProviderConfigs(user1, deps)).length, 2)
    assert.equal((await listProviderConfigs(user2, deps)).length, 1)
    await assert.rejects(
      () => getProviderConfig(user2, first.id, deps),
      error => error instanceof HttpError && error.code === 'ai_config_not_found',
    )
  })

  test('default service switching and deletion promotion are correct', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    const first = await createProviderConfig(user1, baseInput, deps)
    const second = await createProviderConfig(user1, { ...baseInput, name: '第二服务', isDefault: true }, deps)
    assert.equal((await store.getProviderConfig(user1, first.id)).is_default, false)
    assert.equal((await store.getProviderConfig(user1, second.id)).is_default, true)
    const switched = await setDefaultProviderConfig(user1, first.id, deps)
    assert.equal(switched.isDefault, true)
    assert.equal((await store.getProviderConfig(user1, second.id)).is_default, false)
    const deleted = await deleteProviderConfig(user1, first.id, deps)
    assert.equal(deleted.deleted, true)
    assert.equal(deleted.defaultConfigId, second.id)
    assert.equal((await store.getProviderConfig(user1, second.id)).is_default, true)
  })

  test('key updates preserve the old key when blank and manual model updates do not call providers', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    const created = await createProviderConfig(user1, baseInput, deps)
    const before = await store.getProviderConfig(user1, created.id)
    await updateProviderConfig(user1, created.id, { name: '改名' }, deps)
    const afterName = await store.getProviderConfig(user1, created.id)
    assert.equal(afterName.api_key_ciphertext, before.api_key_ciphertext)
    provider.failModels = new AIProviderError('unsupported_models', 'no models')
    const updated = await updateProviderConfig(user1, created.id, { defaultModelId: 'manual-model' }, deps)
    assert.equal(updated.defaultModelId, 'manual-model')
    assert.equal(provider.listCalls, 0)
    const replaced = await updateProviderConfig(user1, created.id, { apiKey: 'sk-replaced-key' }, deps)
    assert.equal(replaced.keyLast4, '-key')
    const stored = await store.getProviderConfig(user1, created.id)
    assert.notEqual(stored.api_key_ciphertext, afterName.api_key_ciphertext)
  })

  test('model list failure does not block saving manual model IDs', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    const created = await createProviderConfig(user1, { ...baseInput, defaultModelId: 'manual-from-form' }, deps)
    provider.failModels = new AIProviderError('unsupported_models', 'no models')
    await assert.rejects(
      () => listProviderModels(user1, created.id, deps),
      error => error instanceof HttpError && error.code === 'model_list_failed',
    )
    const stored = await getProviderConfig(user1, created.id, deps)
    assert.equal(stored.defaultModelId, 'manual-from-form')
  })

  test('connection tests record success/failure and never return key material', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    const created = await createProviderConfig(user1, baseInput, deps)
    const ok = await testProviderConfig(user1, created.id, deps)
    assert.equal(ok.ok, true)
    assert.equal(ok.status, 'ok')
    assert.equal(ok.modelCount, 2)
    assert.equal((await store.getProviderConfig(user1, created.id)).last_test_status, 'ok')
    provider.failModels = new AIProviderError('unsupported_models', 'no models')
    const failed = await testProviderConfig(user1, created.id, deps)
    assert.equal(failed.ok, false)
    assert.equal(failed.status, 'failed')
    assert.match(failed.error, /手动填写模型 ID/)
    assert.doesNotMatch(JSON.stringify(failed), /sk-config-test-value|sk-second-key/)
    assert.equal((await store.getProviderConfig(user1, created.id)).last_test_status, 'failed')
  })

  test('create/update reject unsafe URLs, unsupported protocols and invalid keys', async () => {
    const store = new MockStore()
    const provider = new MockProvider()
    const deps = makeDeps(store, provider)
    for (const baseUrl of [
      'http://api.example.com/v1',
      'https://127.0.0.1/v1',
      'https://169.254.169.254/v1',
      'https://localhost/v1',
    ]) {
      await assert.rejects(
        () => createProviderConfig(user1, { ...baseInput, baseUrl }, deps),
        error => error instanceof HttpError && error.code === 'base_url_rejected',
      )
    }
    await assert.rejects(
      () => createProviderConfig(user1, { ...baseInput, protocol: 'native_openai' }, deps),
      error => error instanceof HttpError && error.code === 'unsupported_protocol',
    )
    const created = await createProviderConfig(user1, baseInput, deps)
    await assert.rejects(
      () => updateProviderConfig(user1, created.id, { baseUrl: 'https://10.0.0.8/v1' }, deps),
      error => error instanceof HttpError && error.code === 'base_url_rejected',
    )
    await assert.rejects(
      () => updateProviderConfig(user1, created.id, { apiKey: 123 }, deps),
      error => error instanceof HttpError && error.code === 'invalid_request',
    )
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
    console.log(`ALL ${tests.length} AI CONFIG TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
