import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-stream-client-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'configApi.ts'),
    path.join(root, 'src', 'lib', 'ai', 'apiClient.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chatContextProtocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chat', 'protocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chat', 'streamClient.ts'),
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
  const { streamAiChat } = require(path.join(outDir, 'src', 'lib', 'ai', 'chat', 'streamClient.js'))
  const { formatAiChatSseEvent } = require(path.join(outDir, 'src', 'lib', 'ai', 'chat', 'protocol.js'))

  const wire = [
    formatAiChatSseEvent('meta', {
      conversationId: 'conv-1', userMessageId: 'u1', assistantMessageId: 'a1',
      requestId: 'r1', model: 'mock-model', feature: 'query', replayed: false,
    }),
    formatAiChatSseEvent('status', { phase: 'generating' }),
    formatAiChatSseEvent('answer', { delta: '第一段' }),
    formatAiChatSseEvent('answer', { delta: '第二段' }),
    formatAiChatSseEvent('usage', {
      inputTokens: 10, cachedInputTokens: 0, outputTokens: 5,
      reasoningTokens: 0, totalTokens: 15, usageRecorded: true,
    }),
    formatAiChatSseEvent('done', {
      finishReason: 'stop', messageId: 'a1', usageRecorded: true, persisted: true,
    }),
  ].join('')

  const responseWith = (parts, status = 200) => new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder()
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  }), {
    status,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  })

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('mobile fetch failure and stalled response body have separate diagnostics', async () => {
    await assert.rejects(streamAiChat('token','安排一周任务',null,{
      fetcher:async()=>{throw new TypeError('Failed to fetch')},onEvent:()=>{}
    }),e=>e.code==='network_error'&&!e.message.includes('Failed to fetch'))
    await assert.rejects(streamAiChat('token','安排一周任务',null,{
      timeoutMs:20,onEvent:()=>{},
      fetcher:async(_,init)=>new Response(new ReadableStream({
        start(controller){init.signal.addEventListener('abort',()=>controller.error(new Error('aborted')))}
      }))
    }),e=>e.code==='stream_timeout')
  })

  test('parses split SSE chunks and dispatches all events in order', async () => {
    const seen = []
    const parts = [wire.slice(0, 13), wire.slice(13, 47), wire.slice(47, 101), wire.slice(101)]
    await streamAiChat('token', '今天做什么', null, {
      fetcher: async () => responseWith(parts),
      onEvent: event => seen.push(event),
    })
    assert.deepEqual(seen.map(item => item.event), ['meta', 'status', 'answer', 'answer', 'usage', 'done'])
    assert.equal(seen[2].data.delta, '第一段')
    assert.equal(seen[5].data.persisted, true)
  })

  test('sends auto mode with the browser time zone and no manual feature switching', async () => {
    let body = null
    await streamAiChat('token', '今天有哪些任务', null, {
      feature: 'auto',
      timeZone: 'Asia/Shanghai',
      clientMessageId: 'auto-1',
      fetcher: async (_url, init) => {
        body = JSON.parse(init.body)
        return responseWith([wire])
      },
      onEvent: () => {},
    })
    assert.equal(body.feature, 'auto')
    assert.equal(body.timeZone, 'Asia/Shanghai')
    assert.equal(body.clientMessageId, 'auto-1')
  })

  test('surfaces JSON errors before the stream starts', async () => {
    await assert.rejects(
      () => streamAiChat('token', '问题', null, {
        fetcher: async () => new Response(JSON.stringify({ error: 'AI 聊天暂未启用', code: 'ai_chat_disabled' }), { status: 503 }),
        onEvent: () => {},
      }),
      error => error.name === 'AiApiError' && error.status === 503 && error.code === 'ai_chat_disabled',
    )
  })

  test('marks a stream without done/error as incomplete', async () => {
    const onlyAnswer = formatAiChatSseEvent('answer', { delta: '只有半截' })
    await assert.rejects(
      () => streamAiChat('token', '问题', null, {
        fetcher: async () => responseWith([onlyAnswer]),
        onEvent: () => {},
      }),
      error => error.code === 'stream_incomplete',
    )
  })

  test('config and history deadlines include reading the response body', async () => {
    const { aiRequestJson } = require(path.join(outDir, 'src', 'lib', 'ai', 'apiClient.js'))
    const { listAiConfigs } = require(path.join(outDir, 'src', 'lib', 'ai', 'configApi.js'))
    const options = {timeoutMs: 10, fetcher: async (_, {signal}) => ({
      ok: true, json: () => new Promise((resolve,reject) => {
        const timer = setTimeout(() => resolve({configs:[]}), 100)
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) })
      })
    })}
    await assert.rejects(listAiConfigs('token', options), error => error.code === 'timeout')
    await assert.rejects(aiRequestJson('/conversation','token', options), error => error.code === 'timeout')
  })

  test('JSON requests distinguish caller cancellation from deadline expiry', async () => {
    const { aiRequestJson } = require(path.join(outDir, 'src', 'lib', 'ai', 'apiClient.js'))
    const fetcher = (_, {signal}) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted','AbortError')))
    })
    const controller = new AbortController()
    const request = aiRequestJson('/chat', 'token', {fetcher}, {signal:controller.signal})
    controller.abort()
    await assert.rejects(request, error => error.code === 'aborted')
    await assert.rejects(aiRequestJson('/conversation', 'token', {fetcher,timeoutMs:5}), error => error.code === 'timeout')
  })

  test('propagates caller cancellation as an aborted error', async () => {
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      () => streamAiChat('token', '问题', null, {
        signal: controller.signal,
        fetcher: async (_url, init) => {
          if (init.signal.aborted) throw new DOMException('aborted', 'AbortError')
          return responseWith([wire])
        },
        onEvent: () => {},
      }),
      error => error.code === 'aborted',
    )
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
  else console.log(`ALL ${tests.length} AI STREAM CLIENT TESTS PASSED`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
