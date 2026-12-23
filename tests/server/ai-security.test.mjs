import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-security-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'crypto.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'ssrf.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'receipt.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'store.ts'),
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
    AiCryptoError,
    decryptAiApiKey,
    encryptAiApiKey,
    parseAiKeyring,
  } = require(path.join(outDir, 'functions', '_lib', 'ai', 'crypto.js'))
  const {
    AiSsrfError,
    assertPublicAddresses,
    classifyAiHost,
    resolveAiHost,
    safeAiFetch,
    validateAiBaseUrl,
    validateAiRequestUrl,
  } = require(path.join(outDir, 'functions', '_lib', 'ai', 'ssrf.js'))
  const { AiAdminStore } = require(path.join(outDir, 'functions', '_lib', 'ai', 'store.js'))
  const { HttpError } = require(path.join(outDir, 'functions', '_lib', 'http.js'))
  const {
    AiReceiptError,
    signAiUsageReceipt,
    verifyAiUsageReceipt,
  } = require(path.join(outDir, 'functions', '_lib', 'ai', 'receipt.js'))

  const keyA = Buffer.alloc(32, 1).toString('base64')
  const keyB = Buffer.alloc(32, 2).toString('base64')
  const keyring = parseAiKeyring(JSON.stringify({ v1: keyA }), 'v1')
  const config = { userId: '11111111-1111-4111-8111-111111111111', configId: '22222222-2222-4222-8222-222222222222' }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('agent pair has matching REST columns and respects cleared conversation generations', async () => {
    const store = Object.create(AiAdminStore.prototype)
    store.getOrCreateConversation = async () => ({id:'conversation', generation:4})
    store.trimChatMessages = async () => {}
    let writes = 0
    store.request = async (table, init) => {
      writes++
      assert.equal(table,'ai_chat_messages')
      const [question,answer] = JSON.parse(init.body)
      assert.deepEqual(Object.keys(question).sort(),Object.keys(answer).sort())
      assert.equal(answer.reply_to_message_id,question.id)
      assert.equal(question.usage,null)
      assert.equal(answer.usage.totalTokens,12)
      return new Response(null,{status:201})
    }
    for (const generation of [3,4]) {
      assert.equal(await store.saveAgentTurn('owner',generation,'问题','回答','model','request',{totalTokens:12}),generation===4)
    }
    assert.equal(writes,1)
  })

  test('AES-256-GCM keyring round-trips and uses independent IVs', async () => {
    const first = await encryptAiApiKey('sk-test-secret-value', { ...config, keyring })
    const second = await encryptAiApiKey('sk-test-secret-value', { ...config, keyring })
    assert.equal(first.keyVersion, 'v1')
    assert.equal(first.last4, 'alue')
    assert.notEqual(first.iv, second.iv)
    assert.notEqual(first.ciphertext, second.ciphertext)
    assert.equal(await decryptAiApiKey(first, { ...config, keyring }), 'sk-test-secret-value')
  })

  test('AAD binds ciphertext to user and config', async () => {
    const encrypted = await encryptAiApiKey('sk-bound-key', { ...config, keyring })
    await assert.rejects(
      () => decryptAiApiKey(encrypted, { ...config, userId: '33333333-3333-4333-8333-333333333333', keyring }),
      error => error instanceof AiCryptoError && error.code === 'decrypt_failed',
    )
    await assert.rejects(
      () => decryptAiApiKey(encrypted, { ...config, configId: '44444444-4444-4444-8444-444444444444', keyring }),
      error => error instanceof AiCryptoError && error.code === 'decrypt_failed',
    )
  })

  test('ciphertext tampering and unknown key versions fail closed', async () => {
    const encrypted = await encryptAiApiKey('sk-tamper-check', { ...config, keyring })
    const tampered = { ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -2)}AA` }
    await assert.rejects(
      () => decryptAiApiKey(tampered, { ...config, keyring }),
      error => error instanceof AiCryptoError && error.code === 'decrypt_failed',
    )
    await assert.rejects(
      () => decryptAiApiKey({ ...encrypted, keyVersion: 'v9' }, { ...config, keyring }),
      error => error instanceof AiCryptoError && error.code === 'unknown_key_version',
    )
  })

  test('keyring supports rotation and rejects malformed material', async () => {
    const rotated = parseAiKeyring(JSON.stringify({ v1: keyA, v2: keyB }), 'v2')
    const encrypted = await encryptAiApiKey('sk-rotation-key', { ...config, keyring: rotated })
    assert.equal(encrypted.keyVersion, 'v2')
    assert.equal(await decryptAiApiKey(encrypted, { ...config, keyring: rotated }), 'sk-rotation-key')
    assert.throws(
      () => parseAiKeyring(JSON.stringify({ v1: 'not-base64' }), 'v1'),
      error => error instanceof AiCryptoError && error.code === 'invalid_keyring',
    )
    assert.throws(
      () => parseAiKeyring(JSON.stringify({ v1: keyA }), 'v2'),
      error => error instanceof AiCryptoError && error.code === 'missing_active_version',
    )
    assert.throws(
      () => parseAiKeyring(undefined, 'v1'),
      error => error instanceof AiCryptoError && error.code === 'missing_keyring',
    )
  })

  test('Base URL validation rejects unsafe protocols, credentials, ports and hosts', () => {
    const bad = [
      ['http://api.example.com', 'insecure_protocol'],
      ['https://user:pass@api.example.com', 'invalid_url'],
      ['https://api.example.com/v1?x=1', 'invalid_url'],
      ['https://api.example.com/v1#frag', 'invalid_url'],
      ['https://api.example.com:8443/v1', 'invalid_port'],
      ['https://localhost/v1', 'forbidden_host'],
      ['https://metadata.google.internal/v1', 'forbidden_host'],
      ['https://127.0.0.1/v1', 'forbidden_ip'],
      ['https://10.0.0.1/v1', 'forbidden_ip'],
      ['https://169.254.169.254/latest/meta-data', 'forbidden_ip'],
      ['https://[::1]/v1', 'forbidden_ip'],
      ['https://[fe80::1]/v1', 'forbidden_ip'],
      ['https://[fec0::1]/v1', 'forbidden_ip'],
      ['https://[fd00:ec2::254]/v1', 'forbidden_ip'],
      ['https://[::ffff:127.0.0.1]/v1', 'forbidden_ip'],
    ]
    for (const [url, code] of bad) {
      assert.throws(() => validateAiBaseUrl(url), error => error instanceof AiSsrfError && error.code === code, url)
    }
    assert.equal(validateAiBaseUrl('https://api.example.com/v1').hostname, 'api.example.com')
    assert.equal(validateAiBaseUrl('https://api.example.com:8443/v1', { allowedPorts: [8443] }).port, '8443')
  })

  test('DNS resolution rejects private answers and accepts public answers', async () => {
    assert.deepEqual(assertPublicAddresses(['93.184.216.34']), undefined)
    assert.throws(
      () => assertPublicAddresses(['93.184.216.34', '10.0.0.8']),
      error => error instanceof AiSsrfError && error.code === 'forbidden_ip',
    )
    assert.throws(
      () => assertPublicAddresses([]),
      error => error instanceof AiSsrfError && error.code === 'dns_failed',
    )
    await assert.rejects(
      () => validateAiRequestUrl('https://api.example.com/v1', { resolver: async () => ['192.168.1.4'] }),
      error => error instanceof AiSsrfError && error.code === 'forbidden_ip',
    )
    const accepted = await validateAiRequestUrl('https://api.example.com/v1', { resolver: async () => ['93.184.216.34'] })
    assert.equal(accepted.hostname, 'api.example.com')
    assert.equal(classifyAiHost('93.184.216.34'), 'ipv4')
    assert.equal(classifyAiHost('2001:4860:4860::8888'), 'ipv6')
    assert.equal(classifyAiHost('api.example.com'), 'hostname')
  })

  test('DNS-over-HTTPS parser reads A and AAAA answers without real network', async () => {
    const dnsFetcher = async (url) => {
      const type = new URL(url).searchParams.get('type')
      const answer = type === 'A'
        ? { Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] }
        : { Status: 0, Answer: [{ type: 28, data: '2606:2800:220:1:248:1893:25c8:1946' }] }
      return new Response(JSON.stringify(answer), { status: 200 })
    }
    const addresses = await resolveAiHost('api.example.com', dnsFetcher)
    assert.deepEqual(addresses.sort(), ['2606:2800:220:1:248:1893:25c8:1946', '93.184.216.34'].sort())
  })

  test('safeAiFetch uses manual redirects and rejects 3xx responses', async () => {
    let captured = null
    const fetcher = async (url, init) => {
      captured = { url, init }
      return new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } })
    }
    await assert.rejects(
      () => safeAiFetch('https://api.example.com/v1/chat/completions', {}, {
        resolver: async () => ['93.184.216.34'],
        fetcher,
      }),
      error => error instanceof AiSsrfError && error.code === 'redirect_forbidden',
    )
    assert.equal(captured.init.redirect, 'manual')
  })

  test('server-signed usage receipts are tamper-resistant, user-bound and expire', async () => {
    const secret = 'receipt-secret-0123456789-abcdefghij'
    const payload = {
      version: 1,
      requestId: '11111111-1111-4111-8111-111111111111',
      userId: config.userId,
      occurredAt: '2026-12-08T10:00:00.000Z',
      issuedAt: '2026-12-08T10:00:00.000Z',
      expiresAt: '2026-12-08T10:05:00.000Z',
      providerConfigId: config.configId,
      providerKey: config.configId,
      providerName: 'Test service',
      protocol: 'openai_compatible',
      model: 'deepseek-chat',
      feature: 'query',
      status: 'success',
      inputTokens: 10,
      cachedInputTokens: 2,
      outputTokens: 3,
      totalTokens: 13,
      usageSource: 'provider',
      pricingId: null,
      pricingVersion: 'v1',
      priceCurrency: 'CNY',
      inputPricePerMillion: 1,
      cachedInputPricePerMillion: 0.5,
      outputPricePerMillion: 2,
      fxRateToCny: 1,
      inputCostCny: 0.000008,
      cachedInputCostCny: 0.000001,
      outputCostCny: 0.000006,
      totalCostCny: 0.000015,
      costStatus: 'estimated',
      latencyMs: 100,
      errorCode: null,
    }
    const token = await signAiUsageReceipt(payload, secret)
    const verified = await verifyAiUsageReceipt(token, secret, config.userId, new Date('2026-12-08T10:01:00.000Z'))
    assert.equal(verified.requestId, payload.requestId)
    assert.equal(verified.totalTokens, 13)
    const tampered = `${token.slice(0, 3)}x${token.slice(4)}`
    await assert.rejects(
      () => verifyAiUsageReceipt(tampered, secret, config.userId, new Date('2026-12-08T10:01:00.000Z')),
      error => error instanceof AiReceiptError && error.code === 'receipt_invalid',
    )
    await assert.rejects(
      () => verifyAiUsageReceipt(token, secret, '33333333-3333-4333-8333-333333333333', new Date('2026-12-08T10:01:00.000Z')),
      error => error instanceof AiReceiptError && error.code === 'receipt_invalid',
    )
    await assert.rejects(
      () => verifyAiUsageReceipt(token, 'wrong-secret-0123456789-abcdefghij', config.userId, new Date('2026-12-08T10:01:00.000Z')),
      error => error instanceof AiReceiptError && error.code === 'receipt_invalid',
    )
    await assert.rejects(
      () => verifyAiUsageReceipt(token, secret, config.userId, new Date('2026-12-08T10:06:00.000Z')),
      error => error instanceof AiReceiptError && error.code === 'receipt_expired',
    )
    await assert.rejects(
      () => signAiUsageReceipt(payload, ''),
      error => error instanceof AiReceiptError && error.code === 'receipt_missing_secret',
    )
  })

  test('AI admin store is limited to fixed AI tables and user filters', async () => {
    const calls = []
    const fetcher = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).includes('ai_provider_configs')) {
        return new Response(JSON.stringify([{ id: 'c1', user_id: config.userId, name: 'cfg' }]), { status: 200 })
      }
      return new Response(JSON.stringify([]), { status: 200 })
    }
    const store = new AiAdminStore({
      SUPABASE_URL: 'https://supabase.test',
      SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service-secret',
    }, 'req-1', fetcher)
    await store.getProviderConfig(config.userId, 'c1')
    await store.listProviderConfigs(config.userId)
    assert.equal(calls.length, 2)
    assert.match(calls[0].url, /\/rest\/v1\/ai_provider_configs\?/)
    assert.match(calls[0].url, /user_id=eq\.11111111-1111-4111-8111-111111111111/)
    assert.match(calls[0].url, /id=eq\.c1/)
    assert.match(calls[1].url, /select=id,user_id,name,protocol/)
    assert.doesNotMatch(calls[1].url, /api_key_ciphertext|api_key_iv/)
    assert.equal(calls[0].init.headers.get('apikey'), 'service-secret')
    assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer service-secret')
    assert.doesNotMatch(calls.map(call => call.url).join('\n'), /user_projects/)
  })

  test('AI admin store keeps usage inserts idempotent and validates cleanup dates', async () => {
    let mode = 'duplicate'
    const fetcher = async (url, init) => {
      if (String(url).includes('ai_usage_events?occurred_at=')) {
        return new Response('', {
          status: 200,
          headers: { 'content-range': '0-0/7' },
        })
      }
      if (mode === 'duplicate') return new Response('', { status: 409 })
      return new Response(JSON.stringify([{ id: 'event-1' }]), { status: 201 })
    }
    const store = new AiAdminStore({
      SUPABASE_URL: 'https://supabase.test',
      SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service-secret',
    }, 'req-2', fetcher)
    assert.equal(await store.insertUsageEvent({ user_id: config.userId, request_id: 'request-1' }), null)
    assert.equal(await store.countUsageEventsForUtcDay('2026-12-08'), 7)
    await assert.rejects(
      () => store.countUsageEventsForUtcDay('2026-02-30'),
      error => error instanceof HttpError && error.status === 400 && error.code === 'invalid_day',
    )
    mode = 'created'
    assert.equal((await store.insertUsageEvent({ user_id: config.userId, request_id: 'request-2' })).id, 'event-1')
  })

  test('AI admin store logs sanitized failures without the service key', async () => {
    const original = console.error
    const logs = []
    console.error = (...args) => logs.push(args)
    try {
      const store = new AiAdminStore({
        SUPABASE_URL: 'https://supabase.test',
        SUPABASE_ANON_KEY: 'anon',
        SUPABASE_SERVICE_ROLE_KEY: 'service-must-not-log',
      }, 'req-3', async () => {
        throw new TypeError('fetch failed service-must-not-log Authorization=Bearer service-must-not-log')
      })
      await assert.rejects(
        () => store.getProviderConfig(config.userId, 'c1'),
        error => error instanceof HttpError && error.status === 503,
      )
      const text = JSON.stringify(logs)
      assert.match(text, /ai_store_fetch_failed/)
      assert.match(text, /fetch failed/)
      assert.doesNotMatch(text, /service-must-not-log|Authorization|Bearer/i)
    } finally {
      console.error = original
    }
  })

  test('AI admin store logs sanitized usage insert HTTP errors', async () => {
    const original = console.error
    const logs = []
    console.error = (...args) => logs.push(args)
    try {
      const store = new AiAdminStore({
        SUPABASE_URL: 'https://supabase.test',
        SUPABASE_ANON_KEY: 'anon',
        SUPABASE_SERVICE_ROLE_KEY: 'service-must-not-log',
      }, 'req-usage-log', async () => new Response(JSON.stringify({
        code: '22P02',
        message: 'invalid input syntax for type uuid: "sk-live-secret-1234567890"',
        details: 'Authorization=Bearer service-must-not-log',
      }), { status: 400, headers: { 'content-type': 'application/json' } }))
      await assert.rejects(
        () => store.insertUsageEvent({ request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
        error => error instanceof HttpError && error.status === 400 && error.code === 'ai_usage_write_failed',
      )
      const text = JSON.stringify(logs)
      assert.match(text, /ai_usage_insert_failed/)
      assert.match(text, /22P02/)
      assert.doesNotMatch(text, /sk-live-secret|service-must-not-log|Bearer/i)
    } finally {
      console.error = original
    }
  })

  test('migration and rollback contain the five AI tables and required RLS boundaries', () => {
    const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261208_p1_ai_security.sql'), 'utf8')
    const rollback = readFileSync(path.join(root, 'supabase', 'rollbacks', '20261208_p1_ai_security_rollback.sql'), 'utf8')
    for (const table of ['ai_provider_configs', 'ai_model_pricing', 'ai_usage_events', 'ai_usage_daily', 'ai_usage_rollup_days']) {
      assert.match(migration, new RegExp(`create table if not exists public\\.${table}`))
      assert.match(rollback, new RegExp(`drop table if exists public\\.${table}`))
    }
    assert.match(migration, /enable row level security/)
    assert.match(migration, /ai_usage_events_select_own/)
    assert.match(migration, /ai_usage_daily_select_own/)
    assert.match(migration, /grant insert on table public\.ai_usage_events to service_role/)
    assert.match(migration, /grant select, delete on table public\.ai_usage_events to service_role/)
    assert.match(migration, /grant select, insert, update, delete on table public\.ai_usage_daily to service_role/)
    assert.match(migration, /grant select on table public\.ai_usage_events to authenticated/)
    assert.doesNotMatch(migration, /\b(create|alter|drop)\s+table[^;]*user_projects/i)
    assert.doesNotMatch(rollback, /\b(create|alter|drop)\s+table[^;]*user_projects/i)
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
    console.log(`ALL ${tests.length} AI SECURITY TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
