import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AlertTriangle, ArrowDown, Copy, Loader2, Lock, Plus, RotateCcw,
  Send, Settings2, Sparkles, Square, Trash2,
} from 'lucide-react'
import type { Project } from '../../../types'
import { EmptyState, Modal, Select } from '../../common'
import {
  getAiConfigStatus, listAiConfigs, listAiModels,
  type AiConfigView, type AiModelOption,
} from '../../../lib/ai/configApi'
import { buildChatContext } from '../../../lib/ai/chatContext'
import { streamAiChat } from '../../../lib/ai/chat/streamClient'
import {
  clearAiConversation, getAiConversation,
  type AiChatMessageView,
} from '../../../lib/ai/chat/conversationApi'
import type { AiChatUsageView } from '../../../lib/ai/chat/protocol'
import {
  buildWriteCandidate,
  type AiWriteCandidate,
  type AiWriteCandidateStatus,
  type AiWritePermission,
} from '../../../lib/ai/writeOperations'
import { isAiWriteFailure } from '../../../lib/ai/writeProtocol'
import { AiOperationPreview } from '../aiOperationPreview'
import { AiMarkdown } from './aiMarkdown'
import { labErrorMessage } from '../../../lib/ai/labSession'

interface AiAssistantPageProps {
  projects: Project[]
  today: string
  userId: string | null
  cloudSession: boolean
  writeEnabled: boolean
  onLogin: () => void
  onNotify: (message: string) => void
  onOpenAiSettings: () => void
  getAccessToken: () => Promise<string | null>
  onApplyWrite: (candidate: AiWriteCandidate) => { ok: boolean; error?: string; cloud?: 'local' | 'pending' }
}

type MessageStatus = 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'error'

interface ChatMessage {
  id: string
  serverId?: string | null
  role: 'user' | 'assistant'
  content: string
  status: MessageStatus
  feature?: 'query' | 'mutate'
  operation: { proposalId?: string; operation?: unknown } | null
  usage: (AiChatUsageView & { usageRecorded?: boolean }) | null
  createdAt: string
  errorCode?: string | null
  model?: string | null
  persisted?: boolean
}

const MAX_QUESTION_CHARS = 4_000
const EXAMPLE_QUESTIONS = [
  '今天有哪些任务？',
  '本周还有哪些未完成任务？',
  '帮我看看项目进度',
  '创建一个明天复习高数的任务',
]

function localId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `${prefix}-${crypto.randomUUID()}`
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function configLabel(config: AiConfigView): string {
  let host = config.baseUrl
  try { host = new URL(config.baseUrl).host } catch { /* keep raw */ }
  return `${config.name} · ${host}`
}

function fromView(message: AiChatMessageView): ChatMessage {
  return {
    id: message.id,
    serverId: message.id,
    role: message.role,
    content: message.content,
    status: message.status === 'streaming' ? 'interrupted' : message.status,
    feature: message.feature,
    operation: message.operation ?? null,
    usage: message.usage ?? null,
    createdAt: message.createdAt,
    errorCode: message.errorCode,
    model: message.model,
  }
}

function AssistantOperation({
  message,
  projects,
  today,
  writeEnabled,
  onApplyWrite,
  onNotify,
}: {
  message: ChatMessage
  projects: Project[]
  today: string
  writeEnabled: boolean
  onApplyWrite: AiAssistantPageProps['onApplyWrite']
  onNotify: (message: string) => void
}) {
  const [status, setStatus] = useState<AiWriteCandidateStatus>('preview')
  const [cloud, setCloud] = useState<'local' | 'pending' | undefined>(undefined)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(false)

  const candidate = useMemo(() => {
    const stored = message.operation
    if (!stored || !Object.prototype.hasOwnProperty.call(stored, 'operation') || stored.operation == null) return null
    const permissions = new Set<AiWritePermission>(['plan:write'])
    const built = buildWriteCandidate(projects, stored.operation, {
      permissions,
      now: message.createdAt,
      today,
      ...(typeof stored.proposalId === 'string' ? { operationId: stored.proposalId } : {}),
    })
    return built
  }, [message.operation, message.createdAt, projects, today])

  if (!message.operation) return null
  if (dismissed) return null
  if (message.operation.operation == null) {
    return <div className="ai-op-empty" role="status"><AlertTriangle size={14}/> AI 未生成可执行操作。</div>
  }
  if (!candidate) return <div className="ai-op-empty" role="status"><AlertTriangle size={14}/> 无法读取该操作候选。</div>
  if (isAiWriteFailure(candidate)) {
    return <div className="ai-op-empty error" role="alert"><AlertTriangle size={14}/> {candidate.error}</div>
  }
  if (!writeEnabled) {
    return <div className="ai-op-empty" role="status"><AlertTriangle size={14}/> 当前环境未启用写操作候选。</div>
  }
  return <AiOperationPreview
    candidate={candidate.value}
    status={status}
    error={error}
    cloud={cloud}
    onConfirm={() => {
      if (status === 'applying' || status === 'applied') return
      setStatus('applying')
      setError('')
      const result = onApplyWrite(candidate.value)
      if (result.ok) {
        setStatus('applied')
        setCloud(result.cloud ?? 'local')
        onNotify(result.cloud === 'pending'
          ? '已应用到本地，云端同步状态见顶部同步指示'
          : '已应用到本地')
      } else {
        setStatus('failed')
        setError(result.error || '写操作应用失败')
      }
    }}
    onCancel={() => { setStatus('cancelled'); setError('') }}
    onReset={() => setDismissed(true)}
  />
}

export function AiAssistantPage({
  projects,
  today,
  userId,
  cloudSession,
  writeEnabled,
  onLogin,
  onNotify,
  onOpenAiSettings,
  getAccessToken,
  onApplyWrite,
}: AiAssistantPageProps) {
  const [configs, setConfigs] = useState<AiConfigView[]>([])
  const [configsLoading, setConfigsLoading] = useState(false)
  const [configsError, setConfigsError] = useState('')
  const [serverChatEnabled, setServerChatEnabled] = useState<boolean | null>(null)
  const [configId, setConfigId] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<AiModelOption[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [mode, setMode] = useState<'query' | 'mutate'>('query')
  const [conversationLoading, setConversationLoading] = useState(false)
  const [conversationError, setConversationError] = useState('')
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [lastQuestion, setLastQuestion] = useState('')
  const [nearBottom, setNearBottom] = useState(true)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [clearLoading, setClearLoading] = useState(false)
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)
  const threadRef = useRef<HTMLDivElement | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  const activeRequestRef = useRef<AbortController | null>(null)
  const nearBottomRef = useRef(true)
  const composingRef = useRef(false)

  useEffect(() => {
    if (!writeEnabled && mode === 'mutate') setMode('query')
  }, [writeEnabled, mode])

  useEffect(() => {
    if (cloudSession) return
    activeRequestRef.current?.abort()
    activeRequestRef.current = null
    setSending(false)
  }, [cloudSession])

  useEffect(() => () => {
    activeRequestRef.current?.abort()
    activeRequestRef.current = null
  }, [userId])

  useEffect(() => {
    if (!cloudSession || !userId) {
      setConfigs([])
      setConfigsError('')
      setServerChatEnabled(null)
      setMessages([])
      setConversationError('')
      return
    }
    let cancelled = false
    ;(async () => {
      setConfigsLoading(true)
      setConfigsError('')
      try {
        const token = await getAccessToken()
        if (!token) throw new Error('请先登录云端账号')
        const list = await listAiConfigs(token)
        if (cancelled) return
        const enabled = list.filter(config => config.enabled)
        setConfigs(enabled)
        const preferred = enabled.find(config => config.isDefault) ?? enabled[0]
        setConfigId(preferred?.id ?? '')
        setModel(preferred?.defaultModelId ?? '')
        if (enabled.length === 0) setConfigsError('没有已启用的 AI 服务，请先到「AI 管理」完成配置。')
        try {
          const status = await getAiConfigStatus(token)
          if (!cancelled) setServerChatEnabled(status.chatEnabled)
        } catch {
          if (!cancelled) setServerChatEnabled(null)
        }
      } catch (error) {
        if (!cancelled) {
          setConfigs([])
          setConfigsError(labErrorMessage(error))
        }
      } finally {
        if (!cancelled) setConfigsLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [cloudSession, userId])

  useEffect(() => {
    const config = configs.find(item => item.id === configId)
    if (!config) {
      setModels([])
      return
    }
    setModel(config.defaultModelId)
    setModels([])
    if (!cloudSession || !configId) return
    let cancelled = false
    ;(async () => {
      setModelsLoading(true)
      try {
        const token = await getAccessToken()
        if (!token) return
        const list = await listAiModels(configId, token)
        if (!cancelled) setModels(list)
      } catch {
        // Model listing is optional; the configured default stays available.
      } finally {
        if (!cancelled) setModelsLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [configId, configs.length])

  useEffect(() => {
    if (!cloudSession || !userId) return
    let cancelled = false
    ;(async () => {
      setConversationLoading(true)
      setConversationError('')
      try {
        const token = await getAccessToken()
        if (!token) throw new Error('登录状态已失效，请重新登录后再试。')
        const view = await getAiConversation(token)
        if (!cancelled) setMessages(view.messages.map(fromView))
      } catch (error) {
        if (!cancelled) {
          setMessages([])
          setConversationError(labErrorMessage(error))
        }
      } finally {
        if (!cancelled) setConversationLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [cloudSession, userId])

  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!viewport) return
    const update = () => setViewportHeight(viewport.height)
    update()
    viewport.addEventListener('resize', update)
    return () => viewport.removeEventListener('resize', update)
  }, [])

  const availableModels = useMemo(() => {
    const options = new Map<string, string>()
    if (model.trim()) options.set(model.trim(), model.trim())
    for (const item of models) {
      const id = typeof item.id === 'string' ? item.id.trim() : ''
      if (!id || options.has(id)) continue
      options.set(id, item.name?.trim() || id)
    }
    return [...options.entries()].map(([id, label]) => ({ id, label }))
  }, [model, models])

  function scrollToBottom() {
    const thread = threadRef.current
    if (!thread) return
    thread.scrollTop = thread.scrollHeight
    nearBottomRef.current = true
    setNearBottom(true)
  }

  function handleThreadScroll() {
    const thread = threadRef.current
    if (!thread) return
    const next = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80
    nearBottomRef.current = next
    setNearBottom(next)
  }

  useEffect(() => {
    if (!nearBottomRef.current) return
    const frame = window.requestAnimationFrame(() => scrollToBottom())
    return () => window.cancelAnimationFrame(frame)
  }, [messages, sending])

  function patchAssistant(id: string, patch: Partial<ChatMessage>) {
    setMessages(prev => prev.map(message => message.id === id ? { ...message, ...patch } : message))
  }

  function handleStreamEvent(assistantId: string, event: { event: string; data: unknown }) {
    if (event.event === 'meta') {
      const data = event.data as { assistantMessageId?: string | null; requestId?: string; model?: string }
      patchAssistant(assistantId, {
        serverId: data.assistantMessageId ?? null,
        ...(data.model ? { model: data.model } : {}),
      })
    } else if (event.event === 'answer') {
      const data = event.data as { delta?: unknown }
      if (typeof data.delta === 'string' && data.delta) {
        setMessages(prev => prev.map(message => message.id === assistantId
          ? { ...message, content: message.content + data.delta }
          : message))
      }
    } else if (event.event === 'operation') {
      const data = event.data as { proposalId?: unknown; operation?: unknown }
      patchAssistant(assistantId, {
        operation: {
          ...(typeof data.proposalId === 'string' ? { proposalId: data.proposalId } : {}),
          operation: data.operation ?? null,
        },
      })
    } else if (event.event === 'usage') {
      const data = event.data as AiChatUsageView & { usageRecorded?: boolean }
      patchAssistant(assistantId, { usage: data })
    } else if (event.event === 'done') {
      const data = event.data as { persisted?: boolean; usageRecorded?: boolean }
      patchAssistant(assistantId, {
        status: 'complete',
        persisted: data.persisted === true,
      })
    } else if (event.event === 'error') {
      const data = event.data as { code?: string; message?: string }
      const code = data.code || 'stream_error'
      const cancelled = code === 'provider_aborted' || code === 'request_cancelled'
      patchAssistant(assistantId, {
        status: cancelled ? 'cancelled' : 'error',
        errorCode: code,
      })
      if (!cancelled && data.message) setSendError(data.message)
    }
  }

  async function sendQuestion(text = input) {
    const question = text.trim()
    if (!question || sending) return
    if (!cloudSession || !userId) { onLogin(); return }
    if (!configId) { setSendError('请先选择 AI 服务。'); return }
    if (serverChatEnabled === false) {
      setSendError('服务端未启用 AI 聊天。Preview 需设置 AI_CHAT_ENABLED=true。')
      return
    }
    if (question.length > MAX_QUESTION_CHARS) {
      setSendError(`问题不能超过 ${MAX_QUESTION_CHARS} 字符。`)
      return
    }
    const token = await getAccessToken()
    if (!token) { setSendError('登录状态已失效，请重新登录后再试。'); return }

    const built = buildChatContext(projects, question, { today })
    const assistantId = localId('assistant')
    const userMessage: ChatMessage = {
      id: localId('user'),
      role: 'user',
      content: question,
      status: 'complete',
      operation: null,
      usage: null,
      createdAt: new Date().toISOString(),
    }
    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      feature: mode,
      operation: null,
      usage: null,
      createdAt: new Date().toISOString(),
      model,
    }
    setInput('')
    setSendError('')
    setLastQuestion(question)
    setSending(true)
    nearBottomRef.current = true
    setNearBottom(true)
    setMessages(prev => [...prev, userMessage, assistantMessage])
    const controller = new AbortController()
    activeRequestRef.current = controller
    try {
      await streamAiChat(token, question, built.context, {
        providerConfigId: configId,
        ...(model ? { model } : {}),
        feature: mode,
        signal: controller.signal,
        onEvent: event => {
          if (controller.signal.aborted) return
          handleStreamEvent(assistantId, event)
        },
      })
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
      if (controller.signal.aborted || code === 'aborted') {
        patchAssistant(assistantId, { status: 'cancelled', errorCode: 'provider_aborted' })
      } else {
        const message = labErrorMessage(error)
        patchAssistant(assistantId, { status: 'error', errorCode: code || 'stream_error' })
        setSendError(message)
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null
        setSending(false)
      }
    }
  }

  function stopGeneration() {
    activeRequestRef.current?.abort()
    activeRequestRef.current = null
    setSending(false)
    setMessages(prev => prev.map(message => message.status === 'streaming'
      ? { ...message, status: 'cancelled', errorCode: 'provider_aborted' }
      : message))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void sendQuestion()
  }

  async function clearConversation() {
    if (clearLoading) return
    setClearLoading(true)
    try {
      if (sending) stopGeneration()
      const token = await getAccessToken()
      if (!token) throw new Error('登录状态已失效，请重新登录后再试。')
      await clearAiConversation(token)
      setMessages([])
      setSendError('')
      setConversationError('')
      setConfirmClearOpen(false)
      onNotify('当前会话已清除，已执行的业务操作不会回滚')
    } catch (error) {
      setSendError(labErrorMessage(error))
    } finally {
      setClearLoading(false)
    }
  }

  function previousUserContent(index: number): string {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (messages[cursor].role === 'user' && messages[cursor].content.trim()) return messages[cursor].content
    }
    return lastQuestion
  }

  function copyAnswer(content: string) {
    void navigator.clipboard.writeText(content).then(() => onNotify('已复制回答')).catch(() => setSendError('复制失败，请手动选择文本'))
  }

  const style = viewportHeight
    ? ({ '--ai-vh': `${Math.round(viewportHeight)}px` } as CSSProperties)
    : undefined

  if (!cloudSession || !userId) {
    return <div className="ai-assistant-page" data-ai-assistant>
      <section className="panel ai-settings-login">
        <div className="ai-login-icon"><Lock size={18}/></div>
        <div><b>需要登录云端账号</b><small>AI 助手使用真实 Supabase 登录和已配置的 AI 服务；对话历史只保存在你自己的账号下。</small></div>
        <button type="button" className="primary-btn small" onClick={onLogin}>登录账号</button>
      </section>
    </div>
  }

  return <div className="ai-assistant-page" style={style} data-ai-assistant>
    <header className="ai-assistant-head">
      <div className="ai-assistant-title">
        <div className="eyebrow">AI ASSISTANT</div>
        <h1>AI 助手</h1>
        <p>只在你主动发起时工作：回答问题或生成任务操作候选，不自动执行。</p>
      </div>
      <div className="ai-assistant-toolbar">
        {writeEnabled && <div className="segmented ai-assistant-mode" role="tablist" aria-label="AI 助手模式">
          <button type="button" role="tab" aria-selected={mode === 'query'} className={mode === 'query' ? 'active' : ''} onClick={() => setMode('query')}>问答</button>
          <button type="button" role="tab" aria-selected={mode === 'mutate'} className={mode === 'mutate' ? 'active' : ''} onClick={() => setMode('mutate')}>任务操作</button>
        </div>}
        <label>Provider
          <Select value={configId} onChange={event => setConfigId(event.target.value)} disabled={configsLoading || configs.length === 0}>
            {configs.map(config => <option key={config.id} value={config.id}>{configLabel(config)}</option>)}
          </Select>
        </label>
        <label>Model
          <Select value={model} onChange={event => setModel(event.target.value)} disabled={!configId || availableModels.length === 0}>
            {availableModels.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </Select>
        </label>
        <span className={`ai-lab-status ${serverChatEnabled === true ? 'ok' : serverChatEnabled === false ? 'off' : 'unknown'}`}>
          {configsLoading || modelsLoading ? <Loader2 size={12} className="ai-spinner"/> : null}
          {serverChatEnabled === true ? '服务端已启用' : serverChatEnabled === false ? '服务端未启用' : '服务端状态未知'}
        </span>
        <button type="button" className="secondary-btn small" onClick={() => setConfirmClearOpen(true)} disabled={messages.length === 0 && !sending && !conversationError}>
          <Plus size={14}/> 新建会话
        </button>
      </div>
    </header>

    {configsError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>{configsError}</span>
      <button type="button" className="text-btn" onClick={onOpenAiSettings}><Settings2 size={13}/> 去 AI 管理</button>
    </div>}
    {serverChatEnabled === false && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>服务端未启用 AI 聊天；Preview 需设置 AI_CHAT_ENABLED=true，生产必须保持关闭。</span>
    </div>}
    {conversationError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>会话历史读取失败：{conversationError}</span>
    </div>}

    <section className="ai-assistant-thread" ref={threadRef} onScroll={handleThreadScroll} aria-live="polite">
      {conversationLoading
        ? <div className="ai-assistant-loading"><Loader2 size={16} className="ai-spinner"/> 正在读取会话…</div>
        : messages.length === 0
          ? <div className="ai-assistant-empty">
              <EmptyState icon={<Sparkles/>} title="开始和 AI 助手对话" desc="问一个关于今天、项目或统计的问题；也可以直接描述要创建或修改的任务。"/>
              <div className="ai-assistant-examples">
                {EXAMPLE_QUESTIONS.map(question => <button key={question} type="button" className="ai-assistant-example" onClick={() => setInput(question)}>{question}</button>)}
              </div>
            </div>
          : messages.map((message, index) => <div key={message.id} className={`ai-assistant-message ${message.role} ${message.status}`}>
              {message.role === 'assistant' && <div className="ai-assistant-message-head"><Sparkles size={13}/> <b>AI 助手</b>{message.model && <span>{message.model}</span>}</div>}
              <div className="ai-assistant-bubble">
                {message.role === 'user'
                  ? <p className="ai-assistant-user-text">{message.content}</p>
                  : message.content
                    ? <AiMarkdown content={message.content}/>
                    : message.status === 'streaming'
                      ? <span className="ai-assistant-generating"><Loader2 size={14} className="ai-spinner"/> 正在生成…</span>
                      : message.feature === 'mutate' && message.operation
                        ? <span className="muted-paragraph">已生成任务操作候选，请检查下方卡片。</span>
                        : <span className="muted-paragraph">没有文本回答。</span>}
                {message.status === 'streaming' && message.content && <span className="ai-stream-cursor" aria-hidden="true"/>}
              </div>
              {message.role === 'assistant' && message.operation && <AssistantOperation
                message={message}
                projects={projects}
                today={today}
                writeEnabled={writeEnabled}
                onApplyWrite={onApplyWrite}
                onNotify={onNotify}
              />}
              {message.role === 'assistant' && <div className="ai-assistant-meta">
                {message.usage && <span>{message.usage.totalTokens === null ? 'Token 未知' : `${message.usage.totalTokens} tokens`}</span>}
                {message.usage?.usageRecorded === false && <span className="warning">用量记录暂不可用</span>}
                {message.persisted === false && <span className="warning">本回答未保存到会话</span>}
                {message.status === 'cancelled' && <span>已停止</span>}
                {message.status === 'error' && <span className="warning">{message.errorCode || '生成失败'}</span>}
                {message.status === 'interrupted' && <span className="warning">上次生成未完成</span>}
              </div>}
              {message.role === 'assistant' && message.content && message.status !== 'streaming' && <div className="ai-assistant-message-actions">
                <button type="button" className="text-btn" onClick={() => copyAnswer(message.content)}><Copy size={13}/> 复制回答</button>
                {message.status === 'error' && <button type="button" className="text-btn" onClick={() => { void sendQuestion(previousUserContent(index)) }}><RotateCcw size={13}/> 重试</button>}
              </div>}
            </div>)}
      <div ref={endRef}/>
    </section>

    {!nearBottom && messages.length > 0 && <button type="button" className="ai-assistant-jump" onClick={scrollToBottom}><ArrowDown size={15}/> 回到最新</button>}

    <div className="ai-assistant-composer-wrap">
      {sendError && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{sendError}</span></div>}
      <form className="ai-assistant-composer" onSubmit={submit}>
        <textarea
          value={input}
          onChange={event => setInput(event.target.value)}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { composingRef.current = false }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !composingRef.current && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void sendQuestion()
            }
          }}
          maxLength={MAX_QUESTION_CHARS}
          rows={3}
          placeholder={sending
            ? 'AI 正在生成，可点击停止…'
            : mode === 'mutate'
              ? '描述要创建、修改或删除的任务，例如：把任务「复习高数」的截止日期改到明天…'
              : '输入问题，例如：今天有哪些任务？本周还有哪些未完成任务？'}
          disabled={sending}
          aria-label="AI 助手输入框"
        />
        <div className="ai-assistant-composer-actions">
          <small>{input.length}/{MAX_QUESTION_CHARS} · Enter 发送，Shift+Enter 换行</small>
          {sending
            ? <button type="button" className="secondary-btn" onClick={stopGeneration}><Square size={14}/> 停止生成</button>
            : <button type="submit" className="primary-btn" disabled={!input.trim() || !configId || serverChatEnabled === false}><Send size={15}/> {mode === 'mutate' ? '生成候选' : '发送'}</button>}
        </div>
      </form>
      <p className="ai-assistant-hint">对话会保存到当前账号；任务操作只生成候选，确认后仍走现有校验和 updateProjects。新建会话不会回滚已执行的操作。</p>
    </div>

    {confirmClearOpen && <Modal title="新建会话" onClose={() => { if (!clearLoading) setConfirmClearOpen(false) }}>
      <div className="ai-assistant-confirm">
        <p>将清除当前会话的 <b>{messages.length}</b> 条消息，并开始一个新会话。</p>
        <p className="muted-paragraph">已执行的业务操作、任务和打卡记录不会受到影响。此操作不可撤销。</p>
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={() => setConfirmClearOpen(false)} disabled={clearLoading}>取消</button>
          <button type="button" className="danger-btn" onClick={() => { void clearConversation() }} disabled={clearLoading}>
            {clearLoading ? <Loader2 size={14} className="ai-spinner"/> : <Trash2 size={14}/>} 确认清除并新建
          </button>
        </div>
      </div>
    </Modal>}
  </div>
}
