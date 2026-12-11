import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-client-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'configApi.ts'),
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
  const {
    AiConfigApiError,
    createAiConfig,
    deleteAiConfig,
    getAiConfigStatus,
    listAiConfigs,
    listAiModels,
    setDefaultAiConfig,
    testAiConfig,
    updateAiConfig,
  } = require(path.join(outDir, 'src', 'lib', 'ai', 'configApi.js'))

  const config = {
    id: 'cfg-1',
    userId: 'u1',
    name: 'Test',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.example.com/v1',
    defaultModelId: 'model-a',
    isDefault: true,
    enabled: true,
    lastTestStatus: 'untested',
    lastTestAt: null,
    lastTestError: null,
    lastTestLatencyMs: null,
    hasKey: true,
    keyLast4: 'alue',
    keyUpdatedAt: '2026-12-09T00:00:00.000Z',
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('client sends auth, paths and never puts a key in reads', async () => {
    const calls = []
    const fetcher = async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ configs: [config] }), { status: 200 })
    }
    const result = await listAiConfigs('access-token', { fetcher })
    assert.deepEqual(result.map(item => item.id), ['cfg-1'])
    assert.equal(calls[0].url, '/api/ai/configs')
    assert.equal(calls[0].init.method, undefined)
    assert.equal(calls[0].init.body, undefined)
    assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer access-token')
    assert.equal(calls[0].init.credentials, 'same-origin')
  })

  test('create/update serialize key only when supplied', async () => {
    const calls = []
    const fetcher = async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ config }), { status: 200 })
    }
    const createInput = {
      name: 'Test', protocol: 'openai_compatible', baseUrl: 'https://api.example.com/v1',
      defaultModelId: 'model-a', apiKey: 'sk-create-secret',
    }
    await createAiConfig(createInput, 'token', { fetcher })
    assert.equal(calls[0].url, '/api/ai/configs')
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(JSON.parse(calls[0].init.body).apiKey, 'sk-create-secret')
    await updateAiConfig('cfg-1', { name: 'Renamed', defaultModelId: 'manual-model' }, 'token', { fetcher })
    assert.equal(calls[1].url, '/api/ai/configs/cfg-1')
    assert.equal(calls[1].init.method, 'PATCH')
    assert.equal('apiKey' in JSON.parse(calls[1].init.body), false)
    await updateAiConfig('cfg-1', { apiKey: 'sk-replace-secret' }, 'token', { fetcher })
    assert.equal(JSON.parse(calls[2].init.body).apiKey, 'sk-replace-secret')
  })

  test('default, test, model and status endpoints map to A1-2 paths', async () => {
    const calls = []
    const fetcher = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ models: [{ id: 'model-a' }] }), { status: 200 })
      if (String(url).endsWith('/test')) return new Response(JSON.stringify({ ok: true, status: 'ok', latencyMs: 12, modelCount: 1 }), { status: 200 })
      if (String(url).endsWith('/default')) return new Response(JSON.stringify({ config }), { status: 200 })
      if (String(url).endsWith('/status')) return new Response(JSON.stringify({ chatEnabled: false, writeEnabled: false, protocols: ['openai_compatible'], keyStorage: 'encrypted' }), { status: 200 })
      return new Response(JSON.stringify({ config }), { status: 200 })
    }
    await setDefaultAiConfig('cfg-1', 'token', { fetcher })
    const result = await testAiConfig('cfg-1', 'token', { fetcher })
    assert.equal(result.ok, true)
    assert.deepEqual((await listAiModels('cfg-1', 'token', { fetcher })).map(item => item.id), ['model-a'])
    const status = await getAiConfigStatus('token', { fetcher })
    assert.equal(status.chatEnabled, false)
    assert.equal(status.writeEnabled, false)
    assert.deepEqual(calls.map(call => call.url), [
      '/api/ai/configs/cfg-1/default',
      '/api/ai/configs/cfg-1/test',
      '/api/ai/configs/cfg-1/models',
      '/api/ai/status',
    ])
  })

  test('errors are status/code based and do not echo response bodies or keys', async () => {
    const fetcher = async () => new Response('{"error":"AI 服务认证失败","code":"invalid_token","detail":"service-must-not-log"}', { status: 401 })
    await assert.rejects(
      () => listAiConfigs('token', { fetcher }),
      error => error instanceof AiConfigApiError
        && error.status === 401
        && error.code === 'invalid_token'
        && error.message === 'AI 服务认证失败',
    )
    const text = await (async () => {
      try { await listAiConfigs('token', { fetcher }) } catch (error) { return JSON.stringify(error) }
    })()
    assert.doesNotMatch(text, /service-must-not-log/)
  })

  test('empty token and timeout fail closed', async () => {
    await assert.rejects(
      () => listAiConfigs('', { fetcher: async () => new Response('{}', { status: 200 }) }),
      error => error instanceof AiConfigApiError && error.status === 401 && error.code === 'missing_token',
    )
    const fetcher = async (_url, init) => await new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
    await assert.rejects(
      () => listAiConfigs('token', { fetcher, timeoutMs: 10 }),
      error => error instanceof AiConfigApiError && error.status === 0 && error.code === 'timeout',
    )
  })

  test('delete returns the server result, including default promotion warnings', async () => {
    let called = ''
    const result = await deleteAiConfig('cfg-1', 'token', {
      fetcher: async url => {
        called = String(url)
        return new Response(JSON.stringify({ deleted: true, defaultConfigId: 'cfg-2' }), { status: 200 })
      },
    })
    assert.equal(called, '/api/ai/configs/cfg-1')
    assert.equal(result.deleted, true)
    assert.equal(result.defaultConfigId, 'cfg-2')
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
    console.log(`ALL ${tests.length} AI CLIENT TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
