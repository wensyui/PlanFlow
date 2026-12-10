import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-lab-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'types.ts'),
    path.join(root, 'src', 'storage.ts'),
    path.join(root, 'src', 'stableJson.ts'),
    path.join(root, 'src', 'data.ts'),
    path.join(root, 'src', 'lib', 'plan.ts'),
    path.join(root, 'src', 'lib', 'meta.ts'),
    path.join(root, 'src', 'lib', 'reviews.ts'),
    path.join(root, 'src', 'lib', 'statsPeriod.ts'),
    path.join(root, 'src', 'lib', 'statsMetrics.ts'),
    path.join(root, 'src', 'lib', 'webPush.ts'),
    path.join(root, 'src', 'lib', 'overdue.ts'),
    path.join(root, 'src', 'lib', 'checklist.ts'),
    path.join(root, 'src', 'lib', 'navigation.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'cost.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chatContextProtocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'selectors.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'registry.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'index.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chatContext.ts'),
    path.join(root, 'src', 'lib', 'ai', 'apiClient.ts'),
    path.join(root, 'src', 'lib', 'ai', 'configApi.ts'),
    path.join(root, 'src', 'lib', 'ai', 'labSession.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--target', 'es2022',
    '--moduleResolution', 'node',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const {
    buildChatHistory,
    labErrorMessage,
    modelOptions,
    summariseContext,
    LAB_MAX_HISTORY_MESSAGES,
  } = require(path.join(outDir, 'src', 'lib', 'ai', 'labSession.js'))
  const { AiApiError } = require(path.join(outDir, 'src', 'lib', 'ai', 'apiClient.js'))
  const { AiConfigApiError } = require(path.join(outDir, 'src', 'lib', 'ai', 'configApi.js'))
  const { PAGE_PARENTS, PAGE_TITLES, isSecondaryPage, pageFromHash } = require(path.join(outDir, 'src', 'lib', 'navigation.js'))

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('navigation no longer exposes the removed AI lab route', () => {
    assert.equal(pageFromHash('#ai-lab'), 'home')
    assert.equal(PAGE_TITLES['ai-lab'], undefined)
    assert.equal(isSecondaryPage('ai-lab'), false)
    assert.equal(PAGE_PARENTS['ai-lab'], undefined)
    assert.equal(isSecondaryPage('assistant'), true)
  })

  test('chat history keeps recent non-error turns and the new question', () => {
    const messages = [
      { role: 'user', content: 'old-1' },
      { role: 'assistant', content: 'old-2' },
      { role: 'user', content: 'old-3' },
      { role: 'assistant', content: 'old-4', error: true },
      { role: 'user', content: 'old-5' },
      { role: 'assistant', content: 'old-6' },
      { role: 'user', content: 'old-7' },
      { role: 'assistant', content: 'old-8' },
    ]
    const history = buildChatHistory(messages, 'new question')
    assert.ok(history.length <= LAB_MAX_HISTORY_MESSAGES)
    assert.equal(history.at(-1).content, 'new question')
    assert.equal(history.at(-1).role, 'user')
    assert.ok(!history.some(item => item.content === 'old-4'))
  })

  test('chat history respects the character budget but keeps the question', () => {
    const messages = [
      { role: 'user', content: 'a'.repeat(5_000) },
      { role: 'assistant', content: 'b'.repeat(5_000) },
    ]
    const history = buildChatHistory(messages, 'short question', 6, 6_000)
    assert.equal(history.at(-1).content, 'short question')
    assert.ok(history.reduce((sum, item) => sum + item.content.length, 0) <= 6_000)
    assert.ok(!history.some(item => item.content.startsWith('aaaa')))
    assert.deepEqual(buildChatHistory(messages, ''), [])
  })

  test('context summaries distinguish empty, injected and truncated', () => {
    assert.deepEqual(summariseContext({ context: null, commands: [], truncated: false, bytes: 0 }), {
      commands: [],
      empty: true,
      truncated: false,
      bytes: 0,
      label: '未注入业务数据',
    })
    const injected = summariseContext({
      context: { version: 1, generatedAt: '2026-12-09T00:00:00.000Z', truncated: true, commands: [] },
      commands: ['query_tasks', 'query_reminders'],
      truncated: true,
      bytes: 456,
    })
    assert.deepEqual(injected.commands, ['query_tasks', 'query_reminders'])
    assert.equal(injected.empty, false)
    assert.equal(injected.truncated, true)
    assert.equal(injected.label, '2 个只读查询 · 已裁剪')
  })

  test('model options prefer the configured default and deduplicate', () => {
    assert.deepEqual(modelOptions('mock-model', [
      { id: 'mock-model', name: 'Mock' },
      { id: 'other' },
      { id: 'other', name: '重复' },
    ]), [
      { id: 'mock-model', label: 'mock-model' },
      { id: 'other', label: 'other' },
    ])
    assert.deepEqual(modelOptions('', []), [])
  })

  test('lab errors map to actionable Chinese messages without leaking details', () => {
    assert.match(labErrorMessage(new AiApiError('x', 401, 'missing_token')), /重新登录/)
    assert.match(labErrorMessage(new AiApiError('x', 429, 'rate_limited')), /请求过于频繁/)
    assert.match(labErrorMessage(new AiApiError('x', 503, 'ai_chat_disabled')), /AI_CHAT_ENABLED=true/)
    assert.match(labErrorMessage(new AiApiError('x', 413, 'context_too_large')), /上下文过大/)
    assert.match(labErrorMessage(new AiConfigApiError('配置读取失败', 500, 'ai_database_error')), /配置读取失败/)
    assert.equal(labErrorMessage(new Error('普通错误')), '普通错误')
    assert.equal(labErrorMessage(null), '请求失败，请稍后重试。')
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
  if (failed > 0) {
    console.error(`${failed} test(s) failed`)
    process.exitCode = 1
  } else {
    console.log(`ALL ${tests.length} AI LAB TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
