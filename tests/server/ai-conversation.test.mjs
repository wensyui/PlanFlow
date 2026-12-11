import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-conversation-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chat', 'protocol.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'auth.ts'),
    path.join(root, 'functions', '_lib', 'rateLimit.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'runtime.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'conversationTypes.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'chatTrim.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'store.ts'),
    path.join(root, 'functions', 'api', 'ai', 'conversation.ts'),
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
  const { handleConversation } = require(path.join(outDir, 'functions', 'api', 'ai', 'conversation.js'))
  const { chatTrimCutoff } = require(path.join(outDir, 'functions', '_lib', 'ai', 'chatTrim.js'))

  const userId = '11111111-1111-4111-8111-111111111111'
  const env = {
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_ANON_KEY: 'anon-test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-test',
    AI_CHAT_ENABLED: 'true',
    AI_WRITE_ENABLED: 'true',
    AI_CHAT_ALLOWED_BRANCHES: 'p1-3a3-chat',
    AI_WRITE_ALLOWED_BRANCHES: 'p1-3a3-chat',
    CF_PAGES_BRANCH: 'p1-3a3-chat',
  }
  const calls = []
  const conversationRow = {
    id: 'conv-1', user_id: userId, generation: 1,
    created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
  }
  const messageRows = [{
    id: 'm1', conversation_id: 'conv-1', user_id: userId, seq: 1, generation: 1,
    role: 'user', status: 'complete', feature: 'query', content: '问题', operation: null,
    usage: null, model: 'mock-model', request_id: 'r1', client_message_id: 'c1',
    reply_to_message_id: null, finish_reason: null, error_code: null,
    created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
  }]
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url)
    calls.push({ url: text, method: init.method || 'GET', body: init.body })
    if (text.includes('/auth/v1/user')) {
      const token = String(init.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
      return token === 'good-token'
        ? new Response(JSON.stringify({ id: userId }), { status: 200 })
        : new Response(JSON.stringify({ error: 'bad token' }), { status: 401 })
    }
    if (text.includes('/rest/v1/rpc/clear_ai_chat_conversation')) {
      return new Response(JSON.stringify(2), { status: 200 })
    }
    if (text.includes('/rest/v1/ai_chat_conversations')) {
      return new Response(JSON.stringify([conversationRow]), { status: 200 })
    }
    if (text.includes('/rest/v1/ai_chat_messages')) {
      const id = /[?&]id=eq\.([^&]+)/.exec(text)?.[1]
      const rows = id ? messageRows.filter(row => row.id === decodeURIComponent(id)) : messageRows
      return new Response(JSON.stringify(rows), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }

  const request = (method, token = 'good-token') => new Request('https://planflow.test/api/ai/conversation', {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

  const call = async (method, envOverride = env, token = 'good-token') => {
    try {
      return await handleConversation({ request: request(method, token), env: envOverride })
    } catch (error) {
      const { errorResponse } = require(path.join(outDir, 'functions', '_lib', 'http.js'))
      return errorResponse(error)
    }
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('GET returns the current conversation and message DTOs without user_id', async () => {
    const response = await call('GET')
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.conversation.id, 'conv-1')
    assert.equal(body.conversation.generation, 1)
    assert.equal(body.messages.length, 1)
    assert.equal(body.messages[0].content, '问题')
    assert.equal(body.messages[0].userId, undefined)
    assert.equal(body.messages[0].user_id, undefined)
    assert.equal(calls.some(item => item.url.includes(`user_id=eq.${userId}`)), true)
  })

  test('DELETE calls the service-role clear RPC and returns the new generation', async () => {
    const response = await call('DELETE')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { cleared: true, generation: 2, messages: [] })
    const rpc = calls.find(item => item.url.includes('/rpc/clear_ai_chat_conversation'))
    assert.ok(rpc)
    assert.equal(rpc.method, 'POST')
    assert.deepEqual(JSON.parse(rpc.body), { p_user_id: userId })
  })

  test('PATCH persists an operation state only for the owning assistant message', async () => {
    messageRows.push({
      id: 'a1', conversation_id: 'conv-1', user_id: userId, seq: 2, generation: 1,
      role: 'assistant', status: 'complete', feature: 'query', content: '', operation: { proposalId: 'op-1', operation: { type: 'task.update' } },
      usage: null, model: 'mock-model', request_id: 'r1', client_message_id: null,
      reply_to_message_id: 'm1', finish_reason: 'stop', error_code: null,
      created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
    })
    try {
      const body = JSON.stringify({ messageId: 'a1', operationId: 'op-1', state: 'applied', resultId: 'task-1' })
      const requestWithBody = new Request('https://planflow.test/api/ai/conversation', {
        method: 'PATCH',
        headers: { authorization: 'Bearer good-token', 'content-type': 'application/json' },
        body,
      })
      let response
      try {
        response = await handleConversation({ request: requestWithBody, env })
      } catch (error) {
        const { errorResponse } = require(path.join(outDir, 'functions', '_lib', 'http.js'))
        response = errorResponse(error)
      }
      assert.equal(response.status, 200)
      const result = await response.json()
      assert.equal(result.messageId, 'a1')
      assert.equal(result.operationId, 'op-1')
      assert.equal(result.state, 'applied')
      const patch = calls.find(item => item.method === 'PATCH' && item.url.includes('/ai_chat_messages'))
      assert.ok(patch)
      const patchBody = JSON.parse(patch.body)
      assert.equal(patchBody.operation.state, 'applied')
      assert.equal(patchBody.operation.proposalId, 'op-1')
      assert.equal(patchBody.operation.resultId, 'task-1')
    } finally {
      messageRows.pop()
    }
  })

  test('chat disabled is rejected before any conversation access', async () => {
    const response = await call('GET', { ...env, AI_CHAT_ENABLED: 'false' })
    assert.equal(response.status, 503)
    assert.equal((await response.json()).code, 'ai_chat_disabled')
  })

  test('production main allows conversation when AI_CHAT_ENABLED is true', async () => {
    const response = await call('GET', { ...env, CF_PAGES_BRANCH: 'main', AI_CHAT_ALLOWED_BRANCHES: '' })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).conversation.id, 'conv-1')
  })

  test('missing bearer token is rejected', async () => {
    const response = await call('GET', env, '')
    assert.equal(response.status, 401)
  })

  test('trim keeps a whole-turn suffix and respects the message cap', () => {
    const rows = [
      { id: '1', seq: 1, role: 'user', content: 'u1' },
      { id: '2', seq: 2, role: 'assistant', content: 'a1' },
      { id: '3', seq: 3, role: 'user', content: 'u2' },
      { id: '4', seq: 4, role: 'assistant', content: 'a2' },
      { id: '5', seq: 5, role: 'user', content: 'u3' },
      { id: '6', seq: 6, role: 'assistant', content: 'a3' },
    ]
    assert.equal(chatTrimCutoff(rows, 4, 1024 * 1024), 3)
    assert.equal(chatTrimCutoff(rows, 3, 1024 * 1024), 3)
    assert.equal(chatTrimCutoff(rows, 300, 1024 * 1024), null)
  })

  test('trim respects the byte cap and never starts on an assistant message', () => {
    const big = 'x'.repeat(10_000)
    const rows = [
      { id: '1', seq: 1, role: 'user', content: big },
      { id: '2', seq: 2, role: 'assistant', content: big },
      { id: '3', seq: 3, role: 'user', content: big },
      { id: '4', seq: 4, role: 'assistant', content: big },
    ]
    assert.equal(chatTrimCutoff(rows, 10, 16 * 1024), 3)
    assert.equal(chatTrimCutoff([...rows.slice(0, 3), { id: '4', seq: 4, role: 'user', content: big }], 10, 16 * 1024), 4)
  })

  let failed = 0
  for (const [name, fn] of tests) {
    try {
      await fn()
      console.log(`PASS ${name}`)
    } catch (error) {
      failed += 1
      console.error(`FAIL ${name}`)
      console.error(error)
    }
  }
  if (failed) process.exitCode = 1
  else console.log(`ALL ${tests.length} AI CONVERSATION TESTS PASSED`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
