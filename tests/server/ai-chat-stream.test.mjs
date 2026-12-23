import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-chat-stream-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'cost.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chatContextProtocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'chat', 'protocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeProtocol.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'auth.ts'),
    path.join(root, 'functions', '_lib', 'rateLimit.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'crypto.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'ssrf.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'store.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'types.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'openai-compatible.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'providers', 'registry.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'configService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'runtime.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'chatService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'chatStreamService.ts'),
    path.join(root, 'functions', '_lib', 'ai', 'routeDeps.ts'),
    path.join(root, 'functions', 'api', 'ai', 'chat', 'stream.ts'),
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
  const { AIProviderError } = require(path.join(outDir, 'functions', '_lib', 'ai', 'providers', 'types.js'))
  const { parseAiKeyring, encryptAiApiKey } = require(path.join(outDir, 'functions', '_lib', 'ai', 'crypto.js'))
  const { runAiChatStream } = require(path.join(outDir, 'functions', '_lib', 'ai', 'chatStreamService.js'))
  const { handleChatStream } = require(path.join(outDir, 'functions', 'api', 'ai', 'chat', 'stream.js'))
  const { openAiCompatibleProvider } = require(path.join(outDir, 'functions', '_lib', 'ai', 'providers', 'openai-compatible.js'))
  const { AiChatSseParser, formatAiChatSseEvent } = require(path.join(outDir, 'src', 'lib', 'ai', 'chat', 'protocol.js'))

  const keyring = parseAiKeyring(JSON.stringify({ v1: Buffer.alloc(32, 7).toString('base64') }), 'v1')
  const userId = '11111111-1111-4111-8111-111111111111'
  const API_KEY = 'sk-stream-must-not-leak-000000000000'

  const makeConfig = async () => {
    const encrypted = await encryptAiApiKey(API_KEY, { userId, configId: 'cfg-1', keyring })
    return {
      id: 'cfg-1', user_id: userId, name: 'Mock 服务', protocol: 'openai_compatible',
      base_url: 'https://api.example.com/v1', default_model_id: 'mock-model',
      is_default: true, enabled: true, last_test_status: 'ok', last_test_at: null,
      last_test_error: null, last_test_latency_ms: null,
      api_key_ciphertext: encrypted.ciphertext, api_key_iv: encrypted.iv,
      api_key_version: encrypted.keyVersion, api_key_last4: encrypted.last4,
      key_updated_at: '2026-12-09T00:00:00.000Z', created_at: '2026-12-09T00:00:00.000Z',
      updated_at: '2026-12-09T00:00:00.000Z',
    }
  }

  class MockStore {
    constructor(config) {
      this.config = config
      this.events = []
      this.failUsage = false
    }
    async getProviderConfig(owner, id) { return owner === userId && id === 'cfg-1' ? structuredClone(this.config) : null }
    async getDefaultProviderConfig(owner) { return owner === userId ? structuredClone(this.config) : null }
    async getActivePricing() { return null }
    async insertUsageEvent(input) {
      if (this.failUsage) throw new Error('usage unavailable')
      if (this.events.some(item => item.request_id === input.request_id)) return null
      const row = { id: `event-${this.events.length + 1}`, ...input }
      this.events.push(row)
      return row
    }
  }

  class MockProvider {
    constructor(chunks = [], error = null) {
      this.protocol = 'openai_compatible'
      this.chunks = chunks
      this.error = error
      this.calls = []
    }
    async listModels() { return [] }
    async complete() { throw new Error('complete must not be used') }
    async *stream(request, connection) {
      this.calls.push({ request, connection })
      if (this.error) throw this.error
      for (const chunk of this.chunks) yield chunk
    }
  }

  class MockConversationStore {
    constructor() {
      this.conversation = {
        id: 'conv-1', user_id: userId, generation: 1,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      }
      this.messages = []
      this.nextSeq = 1
      this.forceStale = false
    }

    async getOrCreateConversation() { return structuredClone(this.conversation) }

    async listRecentChatMessages() { return structuredClone(this.messages) }

    async findChatAssistantReply(owner, conversationId, userMessageId) {
      return structuredClone(this.messages.find(item => item.reply_to_message_id === userMessageId) || null)
    }

    async insertChatUserMessage(input) {
      const existing = this.messages.find(item => item.client_message_id === input.client_message_id)
      if (existing) return { message: structuredClone(existing), duplicate: true }
      const row = {
        id: `msg-${this.nextSeq}`, conversation_id: input.conversation_id, user_id: input.user_id,
        seq: this.nextSeq, generation: input.generation, role: 'user', status: 'complete',
        feature: input.feature, content: input.content, operation: null, usage: null,
        model: input.model, request_id: input.request_id, client_message_id: input.client_message_id,
        reply_to_message_id: null, finish_reason: null, error_code: null,
        created_at: '2026-12-09T10:00:00.000Z', updated_at: '2026-12-09T10:00:00.000Z',
      }
      this.nextSeq += 1
      this.messages.push(row)
      return { message: structuredClone(row), duplicate: false }
    }

    async insertChatAssistantMessage(input) {
      const existing = this.messages.find(item => item.reply_to_message_id === input.reply_to_message_id)
      if (existing) return structuredClone(existing)
      const row = {
        id: `msg-${this.nextSeq}`, conversation_id: input.conversation_id, user_id: input.user_id,
        seq: this.nextSeq, generation: input.generation, role: 'assistant', status: 'streaming',
        feature: input.feature, content: '', operation: null, usage: null,
        model: input.model, request_id: input.request_id, client_message_id: null,
        reply_to_message_id: input.reply_to_message_id, finish_reason: null, error_code: null,
        created_at: '2026-12-09T10:00:00.000Z', updated_at: '2026-12-09T10:00:00.000Z',
      }
      this.nextSeq += 1
      this.messages.push(row)
      return structuredClone(row)
    }

    async updateChatAssistantMessage(owner, messageId, generation, patch) {
      if (this.forceStale) return false
      const row = this.messages.find(item => item.id === messageId && item.generation === generation)
      if (!row) return false
      Object.assign(row, structuredClone(patch), { updated_at: '2026-12-09T10:00:00.000Z' })
      return true
    }
  }

  const makeDeps = (store, provider, overrides = {}) => ({
    store, keyring, ssrf: { allowedPorts: [443] }, timeoutMs: 1_000,
    providerResolver: protocol => protocol === 'openai_compatible' ? provider : null,
    chatEnabled: true, writeEnabled: true, now: () => new Date('2026-12-09T10:00:00.000Z'),
    requestId: 'e1111111-1111-4111-8111-111111111111',
    ...overrides,
  })

  const collect = async (userIdValue, input, deps) => {
    const events = []
    for await (const event of runAiChatStream(userIdValue, input, deps)) events.push(event)
    return events
  }

  const historyMessage = ({
    id, seq, role, content, feature = 'query', requestId = 'old-1',
    clientMessageId = null, replyToMessageId = null, operation = null,
  }) => ({
    id, conversation_id: 'conv-1', user_id: userId, seq, generation: 1,
    role, status: 'complete', feature, content, operation, usage: null,
    model: 'mock-model', request_id: requestId, client_message_id: clientMessageId,
    reply_to_message_id: replyToMessageId,
    finish_reason: role === 'assistant' ? 'stop' : null, error_code: null,
    created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
  })

  const planCreateChunks = (title = '求职项目') => [
    {
      type: 'text',
      delta: JSON.stringify({
        action: {
          type: 'plan.create', target: {},
          changes: {
            title, startDate: '2026-12-12', endDate: '2027-01-31',
            stages: [{ title: '准备阶段', tasks: [{ title: '简历整理' }] }],
          },
        },
        clarification: '',
      }),
    },
    { type: 'finish', reason: 'stop' },
  ]

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('streams answer deltas, separates metadata and usage, and never forwards reasoning', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'reasoning', delta: '内部推理不应暴露' },
      { type: 'text', delta: '第一段' },
      { type: 'text', delta: '第二段' },
      { type: 'usage', usage: { inputTokens: 100, cachedInputTokens: 20, outputTokens: 50, reasoningTokens: 30, totalTokens: 150, source: 'provider' } },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '今天做什么', clientMessageId: 'c1' }, makeDeps(store, provider))
    assert.deepEqual(events.map(item => item.event), ['meta', 'status', 'answer', 'answer', 'usage', 'done'])
    assert.equal(events[0].data.requestId, 'e1111111-1111-4111-8111-111111111111')
    assert.equal(events[2].data.delta, '第一段')
    assert.equal(events[3].data.delta, '第二段')
    assert.equal(events[4].data.reasoningTokens, 30)
    assert.equal(events[4].data.costCny, store.events[0].total_cost_cny)
    assert.equal(events[4].data.usageRecorded, true)
    assert.equal(events[5].data.finishReason, 'stop')
    assert.equal(JSON.stringify(events).includes('内部推理'), false)
    assert.equal(store.events.length, 1)
    assert.equal(store.events[0].status, 'success')
    assert.equal(store.events[0].output_tokens, 50)
    assert.equal(provider.calls.length, 1)
    assert.match(provider.calls[0].request.messages.at(-1).content, /今天做什么/)
    assert.doesNotMatch(provider.calls[0].request.messages[0].content, /内部推理/)
  })

  test('provider failure emits an error event and records provider_error usage', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([], new AIProviderError('upstream', 'upstream down', 500, true))
    const events = await collect(userId, { question: '查询项目' }, makeDeps(store, provider))
    assert.deepEqual(events.map(item => item.event), ['meta', 'status', 'error'])
    assert.equal(events[2].data.code, 'provider_error')
    assert.equal(events[2].data.retryable, true)
    assert.equal(store.events.length, 1)
    assert.equal(store.events[0].status, 'provider_error')
    assert.equal(store.events[0].input_tokens, null)
  })

  test('timeout is mapped to provider_timeout', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([], new AIProviderError('timeout', 'slow', null, true))
    const events = await collect(userId, { question: '查询项目' }, makeDeps(store, provider))
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'provider_timeout')
    assert.equal(store.events[0].status, 'timeout')
  })

  test('usage write failure does not block the completed answer', async () => {
    const store = new MockStore(await makeConfig())
    store.failUsage = true
    const provider = new MockProvider([
      { type: 'text', delta: '回答仍应返回' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '查询项目' }, makeDeps(store, provider))
    assert.equal(events.at(-1).event, 'done')
    assert.equal(events.at(-1).data.usageRecorded, false)
    assert.equal(events.find(item => item.event === 'usage').data.usageRecorded, false)
    assert.equal(events.some(item => item.event === 'answer' && item.data.delta === '回答仍应返回'), true)
  })

  test('mutate mode buffers JSON and emits one operation event without answer deltas', async () => {
    const store = new MockStore(await makeConfig())
    const proposal = { type: 'create_task', projectId: 'p1', stageId: 's1', title: 'AI 任务' }
    const provider = new MockProvider([
      { type: 'text', delta: JSON.stringify({ operation: proposal }) },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '创建任务', feature: 'mutate' }, makeDeps(store, provider))
    assert.equal(events.some(item => item.event === 'answer'), false)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'create_task')
    assert.equal(operation.data.operation.projectId, 'p1')
    assert.equal(operation.data.operation.stageId, 's1')
    assert.equal(operation.data.operation.title, 'AI 任务')
    assert.match(operation.data.proposalId, /^[0-9a-f-]{36}$/i)
    assert.equal(events.at(-1).event, 'done')
  })

  test('auto mode streams a normal answer when the model does not request a write', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '今天没有到期任务。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '今天有哪些任务',
      feature: 'auto',
      timeZone: 'Asia/Shanghai',
    }, makeDeps(store, provider))
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '今天没有到期任务。')
    assert.equal(store.events[0].feature, 'query')
    assert.match(provider.calls[0].request.messages[0].content, /用户本地日期：2026-12-09/)
    assert.match(provider.calls[0].request.messages[0].content, /本次请求已由服务端判定为普通问答或数据查询/)
    assert.doesNotMatch(provider.calls[0].request.messages[0].content, /PLANFLOW_ACTION_/)
    assert.doesNotMatch(provider.calls[0].request.messages[0].content, /当前为只读模式/)
    assert.equal(provider.calls[0].request.maxOutputTokens, 1024)
    assert.equal(events[0].data.intent, 'query')
  })

  test('query prompt covers all unresolved questions and omits repeated disclaimers', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '- 任务-t1（项目-甲 / 阶段-1，todo，截止 2026-12-09）' },
      { type: 'finish', reason: 'stop' },
    ])
    const context = {
      version: 1,
      generatedAt: '2026-12-09T10:00:00.000Z',
      truncated: false,
      commands: [{
        source: 'query_tasks',
        data: {
          items: [{
            taskId: 't1', title: '任务-t1', projectTitle: '项目-甲',
            stageTitle: '阶段-1', status: 'todo', dueDate: '2026-12-09',
          }],
          total: 1,
          truncated: false,
        },
      }],
    }
    const events = await collect(userId, {
      question: '今天有什么任务',
      feature: 'auto',
      context,
    }, makeDeps(store, provider))
    const system = provider.calls[0].request.messages[0].content
    assert.match(system, /找出所有尚未回答的问题、明确请求和补充条件/)
    assert.match(system, /回答所有仍然相关的内容，不要机械地只回答最后一条消息/)
    assert.match(system, /已经回答过的问题不要重复回答/)
    assert.match(system, /被后续消息取消或替代的请求不再执行/)
    assert.match(system, /历史中的创建、修改、删除请求，如果仍然有效且尚未完成，不得当作已回答而忽略/)
    assert.match(system, /不得因为历史提到写操作而生成写操作候选/)
    assert.match(system, /只回答相关内容/)
    assert.match(system, /免责声明（包括快照来源、当前日期、只读限制）/)
    assert.doesNotMatch(system, /必须说明数据来自快照/)
    assert.doesNotMatch(system, /必须说明数据可能不完整/)
    assert.match(provider.calls[0].request.messages[1].content, /任务-t1/)
    assert.equal(events[0].data.intent, 'query')
    assert.equal(events.some(item => item.event === 'operation'), false)
  })

  test('an empty task query result stays empty and does not invite invented tasks', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '今天没有任务。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '今天有什么任务',
      feature: 'auto',
      context: {
        version: 1,
        generatedAt: '2026-12-09T10:00:00.000Z',
        commands: [{
          source: 'query_tasks',
          data: { items: [], total: 0, truncated: false },
        }],
      },
    }, makeDeps(store, provider))
    assert.equal(provider.calls[0].request.messages[1].content.includes('"items":[]'), true)
    assert.match(provider.calls[0].request.messages[0].content, /没有匹配结果时不要编造，也不要补充无关任务/)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '今天没有任务。')
    assert.equal(events.some(item => item.event === 'operation'), false)
  })

  test('a new query stays a query while a prior create request remains visible in history', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      {
        id: 'old-user', conversation_id: 'conv-1', user_id: userId, seq: 1, generation: 1,
        role: 'user', status: 'complete', feature: 'mutate', content: '帮我创建一个任务',
        operation: null, usage: null, model: 'mock-model', request_id: 'old-1',
        client_message_id: 'old-c1', reply_to_message_id: null,
        finish_reason: null, error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
      {
        id: 'old-assistant', conversation_id: 'conv-1', user_id: userId, seq: 2, generation: 1,
        role: 'assistant', status: 'complete', feature: 'mutate', content: '{"action":null}',
        operation: null, usage: null, model: 'mock-model', request_id: 'old-1',
        client_message_id: null, reply_to_message_id: 'old-user',
        finish_reason: 'stop', error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
    )
    const provider = new MockProvider([
      { type: 'text', delta: '今天没有任务。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '今天有什么任务', feature: 'auto', clientMessageId: 'new-c1' },
      makeDeps(store, provider, { conversationStore }),
    )
    const sent = provider.calls[0].request.messages
    assert.equal(events[0].data.intent, 'query')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.match(sent[0].content, /历史中的创建、修改、删除请求，如果仍然有效且尚未完成，不得当作已回答而忽略/)
    assert.match(sent[0].content, /不得因为历史提到写操作而生成写操作候选/)
    assert.equal(sent.some(item => item.content === '帮我创建一个任务'), true)
    assert.equal(sent.at(-1).content, '今天有什么任务')
    assert.equal(sent.filter(item => item.content === '今天有什么任务').length, 1)
  })

  test('consecutive unanswered questions are answered together, not just the last one', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(historyMessage({
      id: 'q1', seq: 1, role: 'user', content: '今天有什么任务', clientMessageId: 'c-q1',
    }))
    const provider = new MockProvider([
      { type: 'text', delta: '今天有 1 个任务；本周完成率 50%。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '本周完成率怎么样', feature: 'auto', clientMessageId: 'c-q2' },
      makeDeps(store, provider, { conversationStore }),
    )
    const sent = provider.calls[0].request.messages.map(item => item.content)
    assert.match(provider.calls[0].request.messages[0].content, /不要机械地只回答最后一条消息/)
    assert.equal(sent.includes('今天有什么任务'), true)
    assert.equal(sent.at(-1), '本周完成率怎么样')
    assert.match(events.find(item => item.event === 'answer').data.delta, /今天有 1 个任务/)
    assert.match(events.find(item => item.event === 'answer').data.delta, /本周完成率 50%/)
    assert.equal(events.some(item => item.event === 'operation'), false)
  })

  test('a pending create request plus a later supplement still reaches write confirmation', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({ id: 'q1', seq: 1, role: 'user', content: '帮我创建一个任务，标题叫测试', feature: 'mutate', clientMessageId: 'c-q1' }),
      historyMessage({ id: 'a1', seq: 2, role: 'assistant', content: '请告诉我要放在哪个项目。', feature: 'mutate', replyToMessageId: 'q1' }),
    )
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'task.create',
            target: { projectTitle: '项目-甲', stageTitle: '阶段-1' },
            changes: { title: '测试', dueDate: '2026-12-10' },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '补充：把截止日期改为明天，放在项目-甲', feature: 'auto', clientMessageId: 'c-q2' },
      makeDeps(store, provider, { conversationStore }),
    )
    const sent = provider.calls[0].request.messages.map(item => item.content)
    assert.equal(events[0].data.intent, 'operation')
    assert.equal(sent.includes('帮我创建一个任务，标题叫测试'), true)
    assert.equal(sent.at(-1), '补充：把截止日期改为明天，放在项目-甲')
    assert.match(provider.calls[0].request.messages[0].content, /本次请求已由服务端判定为业务操作/)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'task.create')
    assert.equal(operation.data.operation.changes.dueDate, '2026-12-10')
  })

  test('a nested plan.create tree passes through the auto gateway unchanged', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'plan.create',
            target: {},
            changes: {
              title: '考研复习计划',
              startDate: '2026-12-15',
              endDate: '2027-03-01',
              stages: [{
                title: '基础阶段',
                tasks: [{
                  title: '数学基础', dueDate: '2026-12-31', priority: 'high', estimatedHours: 20,
                  subtasks: [{ title: '高数', subtasks: [{ title: '极限' }] }],
                }],
              }],
            },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '帮我制定一个考研复习计划', feature: 'auto', clientMessageId: 'c-plan' },
      makeDeps(store, provider),
    )
    assert.equal(events[0].data.intent, 'operation')
    assert.match(provider.calls[0].request.messages[0].content, /子任务最多 3 层/)
    assert.equal(provider.calls[0].request.maxOutputTokens, 4096)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'plan.create')
    assert.equal(operation.data.operation.changes.stages[0].tasks[0].subtasks[0].subtasks[0].title, '极限')
  })

  test('empty assistant operation replies remain as history markers', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({
        id: 'q1', seq: 1, role: 'user', content: '创建常驻打卡「洗澡」，没有开始和截止日期。',
        feature: 'mutate', clientMessageId: 'c-q1',
      }),
      historyMessage({
        id: 'a1', seq: 2, role: 'assistant', content: '', feature: 'mutate', replyToMessageId: 'q1',
        operation: { proposalId: 'old-checkin', operation: { type: 'checkin_task.create' }, state: 'applied' },
      }),
    )
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'plan.create', target: {},
            changes: {
              title: '英语学习项目', startDate: '2026-12-12', endDate: '2027-01-31',
              stages: [{ title: '词汇积累', tasks: [{ title: '每日单词' }] }],
            },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '帮我创建一个完整的英语学习项目计划', feature: 'auto', clientMessageId: 'c-q2' },
      makeDeps(store, provider, { conversationStore }),
    )
    const sent = provider.calls[0].request.messages.map(item => item.content)
    const markerIndex = sent.findIndex(item => item.includes('[操作候选：checkin_task.create，状态：已应用]'))
    assert.ok(markerIndex > 0)
    assert.match(sent[markerIndex - 1], /创建常驻打卡/)
    assert.match(sent.at(-1), /英语学习项目/)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'plan.create')
    assert.equal(events.some(item => item.event === 'operation' && item.data.operation.type === 'checkin_task.create'), false)
  })

  test('CET-6 allocates 40 weekdays and 80 hours across the year boundary', async () => {
    const chunks = planCreateChunks('六级')
    const payload = JSON.parse(chunks[0].delta)
    payload.action.changes.stages[0].tasks = [
      { title: '摸底', estimatedHours: 1 }, { title: '听力', estimatedHours: 3 }, { title: '模考', estimatedHours: 2 },
    ]
    chunks[0].delta = JSON.stringify(payload)
    const provider = new MockProvider(chunks)
    const question = '帮我创建一个学习项目，补充要求：英语六级，每天 2 小时，周末休息，补充要求：从今天（2026-12-17）开始，持续 8 周。创建学习项目，按常规学习路径分阶段拆解为任务，遵守上述工时和休息日，直接生成项目预览。'
    const events = await collect(userId, { question, feature: 'auto', clientMessageId: 'cet6' },
      makeDeps(new MockStore(await makeConfig()), provider))
    const plan = events.find(e => e.event === 'operation').data.operation.changes
    assert.equal(plan.startDate, '2026-12-17')
    assert.equal(plan.endDate, '2027-02-10')
    const tasks = plan.stages[0].tasks
    assert.equal(tasks.reduce((sum,t) => sum + t.estimatedHours, 0), 80)
    assert.ok(tasks[1].estimatedHours > tasks[2].estimatedHours)
    assert.equal(tasks.at(-1).dueDate, plan.endDate)
    assert.ok(tasks.every(t => ![0,6].includes(new Date(t.dueDate).getUTCDay())))
    assert.match(provider.calls[0].request.messages[0].content, /40 个学习日/)
  })

  test('operation truncation returns an explicit error and no candidate', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '{"action":{"type":"plan.create","changes":{"title":"英语"' },
      { type: 'finish', reason: 'length' },
    ])
    const events = await collect(
      userId,
      { question: '帮我制定一个英语学习计划', feature: 'auto', clientMessageId: 'c-truncated' },
      makeDeps(store, provider),
    )
    assert.equal(events.some(item => item.event === 'operation'), false)
    const error = events.find(item => item.event === 'error')
    assert.ok(error)
    assert.equal(error.data.code, 'invalid_ai_output_length')
    assert.match(error.data.message, /截断/)
    assert.equal(provider.calls[0].request.maxOutputTokens, 4096)
    assert.equal(store.events[0].status, 'invalid_output')
    assert.equal(store.events[0].error_code, 'invalid_ai_output_length')
  })

  test('answered or cancelled history is not re-processed by a later query', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({ id: 'q1', seq: 1, role: 'user', content: '帮我创建一个任务，标题叫测试', feature: 'mutate', clientMessageId: 'c-q1' }),
      historyMessage({ id: 'a1', seq: 2, role: 'assistant', content: '已创建任务「测试」。', feature: 'mutate', replyToMessageId: 'q1' }),
      historyMessage({ id: 'q2', seq: 3, role: 'user', content: '算了，不创建了', clientMessageId: 'c-q2' }),
      historyMessage({ id: 'a2', seq: 4, role: 'assistant', content: '好的，不再处理。', replyToMessageId: 'q2' }),
    )
    const provider = new MockProvider([
      { type: 'text', delta: '今天没有任务。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '今天有什么任务', feature: 'auto', clientMessageId: 'c-q3' },
      makeDeps(store, provider, { conversationStore }),
    )
    const sent = provider.calls[0].request.messages.map(item => item.content)
    const system = provider.calls[0].request.messages[0].content
    assert.match(system, /已经回答过的问题不要重复回答/)
    assert.match(system, /被后续消息取消或替代的请求不再执行/)
    assert.equal(sent.includes('已创建任务「测试」。'), true)
    assert.equal(sent.includes('算了，不创建了'), true)
    assert.equal(events[0].data.intent, 'query')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '今天没有任务。')
  })

  test('one message with multiple questions gets one combined answer', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '今天有 1 个任务；本周完成率 50%。' },
      { type: 'finish', reason: 'stop' },
    ])
    const context = {
      version: 1,
      generatedAt: '2026-12-09T10:00:00.000Z',
      commands: [
        {
          source: 'query_tasks',
          data: {
            items: [{ taskId: 't1', title: '任务-t1', projectTitle: '项目-甲', stageTitle: '阶段-1', status: 'todo', dueDate: '2026-12-09' }],
            total: 1,
            truncated: false,
          },
        },
        {
          source: 'query_stats',
          data: { period: { kind: 'week', start: '2026-12-07', end: '2026-12-13' }, completionRate: 50 },
        },
      ],
    }
    const events = await collect(userId, {
      question: '今天有什么任务？本周完成率怎么样？',
      feature: 'auto',
      context,
    }, makeDeps(store, provider))
    const system = provider.calls[0].request.messages[0].content
    assert.match(system, /一条消息包含多个问题时合并回答/)
    assert.match(provider.calls[0].request.messages[1].content, /任务-t1/)
    assert.match(provider.calls[0].request.messages[1].content, /"completionRate":50/)
    const answer = events.find(item => item.event === 'answer').data.delta
    assert.match(answer, /今天有 1 个任务/)
    assert.match(answer, /本周完成率 50%/)
  })

  test('a natural project request succeeds after a read-only history answer', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({ id: 'q1', seq: 1, role: 'user', content: '今天有什么任务', clientMessageId: 'c-q1' }),
      historyMessage({ id: 'a1', seq: 2, role: 'assistant', content: '今天没有到期任务。', replyToMessageId: 'q1' }),
    )
    const provider = new MockProvider(planCreateChunks())
    const events = await collect(userId, {
      question: '按照这个来生成新项目：求职项目',
      feature: 'auto',
      clientMessageId: 'c-natural-create',
    }, makeDeps(store, provider, { conversationStore }))
    const sent = provider.calls[0].request.messages.map(item => item.content)
    assert.equal(events[0].data.intent, 'operation')
    assert.match(provider.calls[0].request.messages[0].content, /本次请求已由服务端判定为业务操作/)
    assert.equal(sent.includes('今天没有到期任务。'), true)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'plan.create')
  })

  test('repeated natural project requests emit a candidate each time', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    for (const clientMessageId of ['repeat-natural-1', 'repeat-natural-2']) {
      const provider = new MockProvider(planCreateChunks())
      const events = await collect(userId, {
        question: '按照这个来生成新项目：求职项目',
        feature: 'auto',
        clientMessageId,
      }, makeDeps(store, provider, { conversationStore }))
      assert.equal(events[0].data.intent, 'operation', clientMessageId)
      const operation = events.find(item => item.event === 'operation')
      assert.ok(operation, clientMessageId)
      assert.equal(operation.data.operation.type, 'plan.create', clientMessageId)
      assert.equal(provider.calls.length, 1, clientMessageId)
    }
  })

  test('an ambiguous business phrasing uses semantic flex and can emit a plan candidate', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider(planCreateChunks())
    const events = await collect(userId, {
      question: '我准备开始求职，把简历、投递和面试弄成一个完整项目',
      feature: 'auto',
      clientMessageId: 'c-flex-create',
    }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'flex')
    assert.match(provider.calls[0].request.messages[0].content, /本次请求尚未被服务端判定为业务操作/)
    assert.equal(provider.calls[0].request.maxOutputTokens, 4096)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'plan.create')
  })

  test('semantic flex can answer instead of creating a candidate when the request is unclear', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: JSON.stringify({ action: null, clarification: '你想整理项目结构还是任务？' }) },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '帮我整理一下求职项目',
      feature: 'auto',
      clientMessageId: 'c-flex-question',
    }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'flex')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '你想整理项目结构还是任务？')
  })

  test('a pending operation can be resumed by an explicit approval without a new keyword', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({ id: 'q1', seq: 1, role: 'user', content: '帮我建立一个求职项目', feature: 'mutate', clientMessageId: 'c-q1' }),
      historyMessage({
        id: 'a1', seq: 2, role: 'assistant', content: '', feature: 'mutate', replyToMessageId: 'q1',
        operation: { proposalId: 'old-plan', operation: { type: 'plan.create' }, state: 'pending' },
      }),
    )
    const provider = new MockProvider(planCreateChunks())
    const events = await collect(userId, {
      question: '批准写入',
      feature: 'auto',
      clientMessageId: 'c-approve',
    }, makeDeps(store, provider, { conversationStore }))
    assert.equal(events[0].data.intent, 'flex')
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'plan.create')
  })

  test('a pending operation does not override a new ordinary query', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      historyMessage({ id: 'q1', seq: 1, role: 'user', content: '帮我建立求职项目', feature: 'mutate', clientMessageId: 'c-q1' }),
      historyMessage({
        id: 'a1', seq: 2, role: 'assistant', content: '', feature: 'mutate', replyToMessageId: 'q1',
        operation: { proposalId: 'old-plan', operation: { type: 'plan.create' }, state: 'pending' },
      }),
    )
    const provider = new MockProvider([
      { type: 'text', delta: '今天没有到期任务。' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '今天有什么任务',
      feature: 'auto',
      clientMessageId: 'c-query',
    }, makeDeps(store, provider, { conversationStore }))
    assert.equal(events[0].data.intent, 'query')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '今天没有到期任务。')
  })

  test('a real create request still uses the operation prompt and emits a candidate', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'task.create',
            target: { projectTitle: '项目-甲', stageTitle: '阶段-1' },
            changes: { title: '新任务' },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '帮我创建一个任务', feature: 'auto' }, makeDeps(store, provider))
    const system = provider.calls[0].request.messages[0].content
    assert.equal(events[0].data.intent, 'operation')
    assert.match(system, /本次请求已由服务端判定为业务操作/)
    assert.doesNotMatch(system, /回答所有仍然相关的内容/)
    assert.doesNotMatch(system, /已经回答过的问题不要重复回答/)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'task.create')
  })

  test('query intent never turns a model write-like reply into an operation', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '{"action":{"type":"checkin_task.create","changes":{"title":"洗澡"}}}' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '今天有什么任务', feature: 'auto' }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'query')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.at(-1).event, 'done')
  })

  test('operation intent asks for missing information without creating a candidate', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '{"action":null,"clarification":"请告诉我要创建在哪个项目。"}' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '帮我创建一个任务', feature: 'auto' }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'operation')
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.find(item => item.event === 'answer').data.delta, '请告诉我要创建在哪个项目。')
    assert.equal(events.at(-1).event, 'done')
    assert.equal(store.events[0].feature, 'mutate')
  })

  test('auto mode routes arrangement phrasing to schedule.plan', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'schedule.plan',
            target: {},
            changes: {
              date: '2026-12-10',
              availableStart: '09:00',
              availableEnd: '10:00',
              blocks: [{
                projectId: 'p1', stageId: 's1', taskId: 't1',
                start: '2026-12-10T09:00', end: '2026-12-10T10:00',
              }],
            },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '把任务 A 安排到明天上午 9 点到 10 点',
      feature: 'auto',
      timeZone: 'Asia/Shanghai',
    }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'operation')
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'schedule.plan')
  })

  test('auto mode emits one schedule.plan operation for a daily plan request', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'schedule.plan',
            target: {},
            changes: {
              date: '2026-12-10',
              windows: [{ start: '09:00', end: '12:00' }],
              blocks: [{
                projectId: 'p1', stageId: 's1', taskId: 't1',
                start: '2026-12-10T09:00', end: '2026-12-10T09:45',
              }],
            },
          },
          clarification: '',
        }),
      },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, {
      question: '帮我安排明天上午的任务',
      feature: 'auto',
      timeZone: 'Asia/Shanghai',
    }, makeDeps(store, provider))
    assert.equal(events[0].data.intent, 'operation')
    assert.equal(events.some(item => item.event === 'answer'), false)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'schedule.plan')
    assert.match(provider.calls[0].request.messages[0].content, /schedule\.plan/)
    assert.equal(provider.calls[0].request.maxOutputTokens, 4096)
    assert.equal(events.at(-1).event, 'done')
  })

  test('auto mode emits a real action candidate and normalizes 12/15 with the trusted date', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([])
    provider.stream = async function* () {
      yield {
        type: 'text',
        delta: JSON.stringify({
          action: {
            type: 'task.update',
            target: { taskTitle: '新增手机电脑' },
            changes: { dueDate: '12/15' },
          },
          clarification: '',
        }),
      }
      yield { type: 'finish', reason: 'stop' }
    }
    const events = await collect(userId, {
      question: '把新增手机电脑的截止日期改为12/15',
      feature: 'auto',
      timeZone: 'Asia/Shanghai',
    }, makeDeps(store, provider))
    assert.equal(events.some(item => item.event === 'answer'), false)
    const operation = events.find(item => item.event === 'operation')
    assert.ok(operation)
    assert.equal(operation.data.operation.type, 'task.update')
    assert.equal(operation.data.operation.target.taskTitle, '新增手机电脑')
    assert.equal(operation.data.operation.changes.dueDate, '2026-12-15')
    assert.equal(store.events[0].feature, 'mutate')
    assert.equal(events.at(-1).event, 'done')
  })

  test('auto mode reports a fake or invalid action instead of pretending a candidate exists', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([])
    provider.stream = async function* () {
      yield { type: 'text', delta: 'not-json' }
      yield { type: 'finish', reason: 'stop' }
    }
    const events = await collect(userId, {
      question: '删除常驻打卡洗澡',
      feature: 'auto',
    }, makeDeps(store, provider))
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'invalid_ai_output')
    assert.match(events.at(-1).data.message, /操作无效/)
    assert.equal(store.events[0].status, 'invalid_output')
  })

  test('invalid mutate output is recorded as invalid_output and not emitted as operation', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: 'not json' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(userId, { question: '创建任务', feature: 'mutate' }, makeDeps(store, provider))
    assert.equal(events.some(item => item.event === 'operation'), false)
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'invalid_ai_output')
    assert.equal(store.events.length, 1)
    assert.equal(store.events[0].status, 'invalid_output')
  })

  test('cancel is reported as provider_aborted and partial output is flagged', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '部分回答' },
    ])
    const original = provider.stream.bind(provider)
    provider.stream = async function* (request, connection) {
      for await (const chunk of original(request, connection)) yield chunk
      throw new AIProviderError('aborted', 'cancelled', null, false)
    }
    const events = await collect(userId, { question: '查询项目' }, makeDeps(store, provider))
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'provider_aborted')
    assert.equal(events.at(-1).data.partial, true)
  })

  test('cancel persists the partial assistant message as cancelled', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    const provider = new MockProvider([{ type: 'text', delta: '半截回答' }])
    const original = provider.stream.bind(provider)
    provider.stream = async function* (request, connection) {
      for await (const chunk of original(request, connection)) yield chunk
      throw new AIProviderError('aborted', 'cancelled', null, false)
    }
    const events = await collect(
      userId,
      { question: '取消的问题', clientMessageId: 'cancel-c1' },
      makeDeps(store, provider, { conversationStore }),
    )
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'provider_aborted')
    const assistant = conversationStore.messages.find(item => item.role === 'assistant')
    assert.equal(assistant.status, 'cancelled')
    assert.equal(assistant.content, '半截回答')
    assert.equal(assistant.error_code, 'provider_aborted')
  })

  test('analysis suggestions persist a preview with no model calls and reject other mutations', async () => {
    const provider = new MockProvider([])
    const conversationStore = new MockConversationStore()
    const deps = makeDeps(new MockStore(await makeConfig()), provider, { conversationStore })
    const suggestedAction = { type: 'task.update', target: { projectId: 'p', stageId: 's', taskId: 't' }, changes: { dueDate: '2026-12-20' } }
    const body = { question: '调整截止日期', feature: 'auto', clientMessageId: 'next-task', suggestedAction }
    const events = await collect(userId, body, deps)
    assert.deepEqual(events.find(e => e.event === 'operation').data.operation, suggestedAction)
    for (const suggestion of [
      {type:'task.transfer',target:{projectId:'p',stageId:'s',taskId:'t'},changes:{}},
      {type:'important_day.create',target:{},changes:{title:'生日',date:'2026-12-20',repeat:'yearly'}},
      {type:'task.update',target:{projectId:'__planflow_inbox__',stageId:'__planflow_capture__',taskId:'t'},changes:{priority:'high'}},
    ]) {
      const revised = await collect(userId,{...body,clientMessageId:'revise-'+suggestion.type,suggestedAction:suggestion},deps)
      assert.deepEqual(revised.find(e=>e.event==='operation').data.operation,suggestion)
      assert.equal(revised.at(-1).data.persisted,true)
    }
    const batch = { type: 'task.batch', actions: [suggestedAction, { ...suggestedAction, target: { ...suggestedAction.target, taskId: 't2' } }] }
    const bulk = await collect(userId, { ...body, clientMessageId: 'batch-test', suggestedAction: batch }, deps)
    assert.deepEqual(bulk.find(e => e.event === 'operation').data.operation, batch)
    assert.equal(bulk.find(e => e.event === 'usage').data.costCny, 0)
    await assert.rejects(collect(userId, { ...body, suggestedAction: { ...batch, actions: [suggestedAction, suggestedAction] } }, deps))
    assert.equal(events.at(-1).data.persisted, true)
    await assert.rejects(collect(userId, body, { ...deps, writeEnabled: false }))
    await assert.rejects(collect(userId, { ...body, suggestedAction: { ...suggestedAction, changes: { status: 'done' } } }, deps))
    await assert.rejects(collect(userId, { ...body, suggestedAction: { ...suggestedAction, type: 'task.delete', changes: {} } }, deps))
    assert.equal(provider.calls.length, 0)
  })

  test('one-hour stage review preserves total work on successful and truncated model responses', async () => {
    const row = {title:'验收',reason:'检查',dueDate:'2026-12-20',priority:'high',estimatedHours:2.5}
    for (const reason of ['stop','length','oversize']) {
      const tasks = [row,{...row,title:'测试',estimatedHours:reason==='oversize'?25:3}]
      const parts = Array.from({length:6},(_,i)=>['步骤'+i,'成果'+i])
      const model = new MockProvider([{type:'text',delta:reason==='length'?'{':JSON.stringify({parts})},{type:'finish',reason}])
      const events = await collect(userId,{question:'复核阶段方案，拆成不超过一个小时的任务',feature:'auto',
        context:{version:1,generatedAt:new Date().toISOString(),truncated:false,commands:[
          {source:'query_action_targets',data:{review:{tasks,request:'拆成不超过一个小时的任务'}}}]},
        taskDestination:{projectId:'p',stageId:'s',expand:true}},
        makeDeps(new MockStore(await makeConfig()),model))
      assert.equal(events.at(-1).event,'done')
      if (reason==='oversize') {
        assert.equal(model.calls.length,0)
        assert.match(events.find(e=>e.event==='answer').data.delta,/分批/)
        continue
      }
      assert.equal(model.calls[0].request.maxOutputTokens,8192)
      const result = events.find(e=>e.event==='operation').data.operation
      assert.deepEqual(result.tasks.map(t=>t.estimatedHours),[1,1,0.5,1,1,1])
      assert.equal(result.tasks[0].title,reason==='stop'?'步骤0':'验收（1/3）')
      if (reason==='length') assert.match(events.find(e=>e.event==='answer').data.delta,/分段/)
    }
  })

  test('scoped supplements accept simple task fields and ignore unrelated history', async () => {
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(historyMessage({ id: 'before', seq: 1, role: 'user', content: '无关历史' }))
    const row = {title:'验收',reason:'核对提醒',dueDate:'2026-12-20',estimatedHours:2.5,priority:'high'}
    const tasks = [row, {...row,title:'发布'}]
    for (const payload of [{tasks},{tasks,stageId:'elsewhere'}]) {
      const model = new MockProvider([{type:'text',delta:JSON.stringify(payload)},{type:'finish',reason:'stop'}])
      const output = await collect(userId,{question:'复核阶段方案',feature:'auto',
        context:{version:1,generatedAt:new Date().toISOString(),truncated:false,commands:[
          {source:'query_action_targets',data:{review:{shortage:2.5,request:'细化验收标准'}}}]},
        taskDestination:{projectId:'p',stageId:'s',expand:true}},
        makeDeps(new MockStore(await makeConfig()),model))
      assert.equal(model.calls.length, 1)
      assert.match(JSON.stringify(model.calls[0].request.messages), /细化验收标准/)
      assert.deepEqual(output.find(e=>e.event==='operation')?.data.operation,
        payload.stageId ? undefined : {type:'stage.plan',projectId:'p',stageId:'s',tasks})
    }
    const provider = new MockProvider([{type:'text', delta: JSON.stringify({title:'验证提醒',dueDate:'2026-12-20',priority:'high',estimatedHours:2})}, {type:'finish',reason:'stop'}])
    const taskDestination = {projectId:'p',stageId:'s'}
    const events = await collect(userId, {question:'请为项目「app优化」的「Agent Flow」阶段补充一项任务',feature:'auto',clientMessageId:'compact',taskDestination},
      makeDeps(new MockStore(await makeConfig()), provider, {conversationStore}))
    assert.deepEqual(events.find(e => e.event === 'operation').data.operation, {type:'task.create',target:taskDestination,changes:{title:'验证提醒',dueDate:'2026-12-20',priority:'high'}})
    assert.doesNotMatch(JSON.stringify(provider.calls[0].request.messages), /无关历史|schedule.plan/)
  })

  test('supplement task previews are bound to the chosen project and stage', async () => {
    const request = { question: '帮我补充任务', feature: 'auto', taskDestination: { projectId: 'p', stageId: 's' } }
    for (const projectId of ['p', 'other']) {
      const action = { type: 'task.create', target: { projectId }, changes: { title: '整理复盘记录' } }
      const provider = new MockProvider([{ type: 'text', delta: JSON.stringify({ action }) }, { type: 'finish', reason: 'stop' }])
      const events = await collect(userId, { ...request, clientMessageId: projectId }, makeDeps(new MockStore(await makeConfig()), provider))
      const proposed = events.find(e => e.event === 'operation')
      if (projectId === 'p') assert.deepEqual(proposed.data.operation.target, request.taskDestination)
      else {
        assert.equal(proposed, undefined)
        assert.ok(events.some(e => e.event === 'error'))
      }
    }
  })

  test('implicit reminder after applied creation updates only its result ID without model calls', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    const provider = new MockProvider([])
    const deps = makeDeps(store, provider, { conversationStore })
    conversationStore.messages.push(historyMessage({ id: 'created', seq: 1, role: 'assistant', content: '',
      operation: { proposalId: 'p1', state: 'applied', resultId: 'actual-id', operation: {
        type: 'checkin_task.create', target: {}, changes: { title: '招聘网站每日浏览', endDate: '2027-03-01' },
      } } }))
    const request = { question: '再增加每天早上8点的提醒', feature: 'auto', reviseCheckin: 'p1', appliedCheckinId: 'actual-id', clientMessageId: 'after-confirm' }
    const events = await collect(userId, request, deps)
    assert.deepEqual(events.find(e => e.event === 'operation').data.operation, {
      type: 'checkin_task.update', target: { checkinTaskId: 'actual-id' },
      changes: { reminderEnabled: true, reminderTime: '08:00' },
    })
    await assert.rejects(collect(userId, { ...request, appliedCheckinId: 'other-id', clientMessageId: 'other' }, deps), /同步/)
    assert.equal(provider.calls.length, 0)
  })

  test('pending check-in edits retain the draft and cannot switch targets', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    const draft = { type: 'checkin_task.create', target: {}, changes: { title: '招聘网站每日浏览', reminderTime: '09:30' } }
    conversationStore.messages.push(historyMessage({ id: 'a1', seq: 1, role: 'assistant', content: '',
      operation: { proposalId: 'draft-id', operation: draft, state: 'pending' } }))
    const provider = new MockProvider([{ type: 'text', delta: JSON.stringify({ action: {
      type: 'checkin_task.update', target: { checkinTaskTitle: '每日阅读' }, changes: { startDate: '2026-12-18' },
    } }) }, { type: 'finish', reason: 'stop' }])
    const deps = { ...makeDeps(store, provider, { conversationStore }), now: () => new Date('2026-12-18T08:00:00Z') }
    const request = { feature: 'auto', reviseCheckin: 'draft-id', timeZone: 'UTC' }
    const pending = await collect(userId, { ...request, clientMessageId: 'pending-reminder', question: '再增加每天早上8点的提醒' }, deps)
    assert.deepEqual(pending.find(e => e.event === 'operation').data.operation, {
      type: 'checkin_task.create', target: {}, changes: { title: '招聘网站每日浏览', reminderEnabled: true, reminderTime: '08:00' },
    })
    assert.equal(provider.calls.length, 0)
    const events = await collect(userId, { ...request, clientMessageId: 'dates', question: '开始日期改为今天，结束为这个月底' }, deps)
    const action = events.find(e => e.event === 'operation').data.operation
    assert.equal(action.type, draft.type)
    assert.deepEqual(action.changes, { ...draft.changes, reminderEnabled: true, startDate: '2026-12-18', endDate: '2026-12-31' })
    assert.equal(provider.calls.length, 0)
    const bad = await collect(userId, { ...request, clientMessageId: 'infer', question: '你根据我的情况自己考虑开始结束日期' }, deps)
    assert.ok(bad.some(e => e.event === 'error'))
    assert.ok(!bad.some(e => e.event === 'operation'))
    const suggest = new MockProvider([{ type: 'text', delta: JSON.stringify({ action: {
      ...draft, changes: { title: draft.changes.title, startDate: '2026-12-18', endDate: '2027-03-01' },
    } }) }, { type: 'finish', reason: 'stop' }])
    const suggested = await collect(userId, { ...request, clientMessageId: 'recommend', question: '你根据我的情况自己考虑开始结束日期' },
      makeDeps(store, suggest, { conversationStore }))
    const revised = suggested.find(e => e.event === 'operation').data.operation
    assert.equal(revised.changes.endDate, '2027-03-01')
    assert.equal(revised.changes.reminderTime, '09:30')
    assert.match(suggest.calls[0].request.messages[0].content, /禁止改其他打卡/)
  })

  test('each plan supplement persists a visible exchange without model calls', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    const provider = new MockProvider([])
    for (const [question, planStep] of [['帮我创建一个学习项目', 'subject'], ['英语六级', 'hours'], ['每天两小时', 'duration']]) {
      const events = await collect(userId, { question, planStep, feature: 'auto', clientMessageId: planStep },
        makeDeps(store, provider, { conversationStore }))
      assert.equal(events.at(-1).data.persisted, true)
      assert.equal(conversationStore.messages.at(-2).content, question)
      assert.equal(conversationStore.messages.at(-1).content, events.find(e => e.event === 'answer').data.delta)
    }
    assert.equal(provider.calls.length, 0)
  })

  test('persists user and assistant messages and uses stored history, not client history', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      {
        id: 'old-user', conversation_id: 'conv-1', user_id: userId, seq: 1, generation: 1,
        role: 'user', status: 'complete', feature: 'query', content: '上一轮问题', operation: null,
        usage: null, model: 'mock-model', request_id: 'old-1', client_message_id: 'old-c1',
        reply_to_message_id: null, finish_reason: null, error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
      {
        id: 'old-assistant', conversation_id: 'conv-1', user_id: userId, seq: 2, generation: 1,
        role: 'assistant', status: 'complete', feature: 'query', content: '上一轮回答', operation: null,
        usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 2, reasoningTokens: 0, totalTokens: 3, usageRecorded: true },
        model: 'mock-model', request_id: 'old-1', client_message_id: null,
        reply_to_message_id: 'old-user', finish_reason: 'stop', error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
    )
    const provider = new MockProvider([
      { type: 'text', delta: '新的回答' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '新的问题', clientMessageId: 'new-c1' },
      makeDeps(store, provider, { conversationStore }),
    )
    assert.equal(events[0].event, 'meta')
    assert.equal(events[0].data.conversationId, 'conv-1')
    assert.match(events[0].data.userMessageId, /^msg-/)
    assert.match(events[0].data.assistantMessageId, /^msg-/)
    assert.notEqual(events[0].data.userMessageId, events[0].data.assistantMessageId)
    assert.equal(events.at(-1).event, 'done')
    assert.equal(events.at(-1).data.persisted, true)
    assert.equal(conversationStore.messages.length, 4)
    const user = conversationStore.messages.find(item => item.client_message_id === 'new-c1')
    assert.equal(user.content, '新的问题')
    const assistant = conversationStore.messages.find(item => item.reply_to_message_id === user.id)
    assert.equal(assistant.status, 'complete')
    assert.equal(assistant.content, '新的回答')
    assert.equal(assistant.finish_reason, 'stop')
    assert.equal(assistant.usage.usageRecorded, true)
    const sent = provider.calls[0].request.messages.map(item => item.content)
    assert.equal(sent.includes('上一轮问题'), true)
    assert.equal(sent.includes('上一轮回答'), true)
    assert.equal(sent.some(item => item === ''), false)
    assert.equal(sent.at(-1), '新的问题')
  })

  test('duplicate clientMessageId replays the stored reply without calling the provider', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.messages.push(
      {
        id: 'dup-user', conversation_id: 'conv-1', user_id: userId, seq: 1, generation: 1,
        role: 'user', status: 'complete', feature: 'query', content: '重复问题', operation: null,
        usage: null, model: 'mock-model', request_id: 'dup-request', client_message_id: 'dup-c1',
        reply_to_message_id: null, finish_reason: null, error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
      {
        id: 'dup-assistant', conversation_id: 'conv-1', user_id: userId, seq: 2, generation: 1,
        role: 'assistant', status: 'complete', feature: 'query', content: '已存回答',
        operation: null,
        usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 2, reasoningTokens: 0, totalTokens: 3, usageRecorded: true },
        model: 'mock-model', request_id: 'dup-request', client_message_id: null,
        reply_to_message_id: 'dup-user', finish_reason: 'stop', error_code: null,
        created_at: '2026-12-09T09:00:00.000Z', updated_at: '2026-12-09T09:00:00.000Z',
      },
    )
    const provider = new MockProvider([{ type: 'text', delta: '不应生成' }])
    const events = await collect(
      userId,
      { question: '重复问题', clientMessageId: 'dup-c1' },
      makeDeps(store, provider, { conversationStore }),
    )
    assert.equal(provider.calls.length, 0)
    assert.equal(events[0].data.replayed, true)
    assert.equal(events.some(item => item.event === 'answer' && item.data.delta === '已存回答'), true)
    assert.equal(events.at(-1).event, 'done')
  })

  test('a clear during streaming makes the final update stale and never revives the conversation', async () => {
    const store = new MockStore(await makeConfig())
    const conversationStore = new MockConversationStore()
    conversationStore.forceStale = true
    const provider = new MockProvider([
      { type: 'text', delta: '流式内容' },
      { type: 'finish', reason: 'stop' },
    ])
    const events = await collect(
      userId,
      { question: '清除中的问题', clientMessageId: 'stale-c1' },
      makeDeps(store, provider, { conversationStore }),
    )
    assert.equal(events.some(item => item.event === 'done'), false)
    assert.equal(events.at(-1).event, 'error')
    assert.equal(events.at(-1).data.code, 'conversation_cleared')
    assert.equal(events.at(-1).data.partial, true)
  })

  test('the OpenAI-compatible adapter parses reasoning, text, final usage and finish', async () => {
    const wire = [
      'data: {"choices":[{"delta":{"reasoning_content":"思考中"}}]}',
      'data: {"choices":[{"delta":{"content":"回答"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"completion_tokens_details":{"reasoning_tokens":3}}}',
      'data: [DONE]',
      '',
    ].join('\n\n')
    const encoded = new TextEncoder().encode(wire)
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoded.slice(0, 17))
        controller.enqueue(encoded.slice(17, 49))
        controller.enqueue(encoded.slice(49))
        controller.close()
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    const connection = {
      protocol: 'openai_compatible', baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test', model: 'mock-model', timeoutMs: 1_000,
      ssrf: { allowedPorts: [443] },
      resolver: async () => ['1.1.1.1'],
      fetcher: async () => response,
    }
    const chunks = []
    for await (const chunk of openAiCompatibleProvider.stream({
      messages: [{ role: 'user', content: '问题' }],
      responseFormat: 'text', maxOutputTokens: 20, temperature: 0,
    }, connection)) chunks.push(chunk)
    assert.equal(chunks.filter(item => item.type === 'reasoning').map(item => item.delta).join(''), '思考中')
    assert.equal(chunks.filter(item => item.type === 'text').map(item => item.delta).join(''), '回答')
    const usage = chunks.find(item => item.type === 'usage')
    assert.equal(usage.usage.totalTokens, 15)
    assert.equal(usage.usage.reasoningTokens, 3)
    assert.equal(chunks.find(item => item.type === 'finish').reason, 'stop')
  })

  test('the route returns text/event-stream and writes the generator to the wire', async () => {
    const store = new MockStore(await makeConfig())
    const provider = new MockProvider([
      { type: 'text', delta: '线路回答' },
      { type: 'finish', reason: 'stop' },
    ])
    const originalFetch = globalThis.fetch
    globalThis.fetch = async url => {
      if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 })
      throw new Error(`unexpected fetch: ${url}`)
    }
    try {
      const request = new Request('https://planflow.test/api/ai/chat/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer good-token' },
        body: JSON.stringify({ question: '线路问题', clientMessageId: 'wire-c1' }),
      })
      const response = await handleChatStream({ request, env: { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-test' }, params: {} }, makeDeps(store, provider))
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type') || '', /text\/event-stream/)
      const wire = await response.text()
      assert.match(wire, /event: meta/)
      assert.match(wire, /event: answer/)
      assert.match(wire, /event: done/)
      assert.match(wire, /线路回答/)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('SSE encoder and incremental parser preserve event boundaries and split chunks', () => {
    const wire = formatAiChatSseEvent('answer', { delta: '你好' })
      + formatAiChatSseEvent('done', { finishReason: 'stop', messageId: null, usageRecorded: true, persisted: false })
    const parser = new AiChatSseParser()
    const events = []
    for (const part of [wire.slice(0, 7), wire.slice(7, 19), wire.slice(19)]) {
      events.push(...parser.push(part))
    }
    events.push(...parser.flush())
    assert.deepEqual(events.map(item => item.event), ['answer', 'done'])
    assert.equal(events[0].data.delta, '你好')
    assert.equal(events[1].data.usageRecorded, true)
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
  else console.log(`ALL ${tests.length} AI STREAM TESTS PASSED`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
