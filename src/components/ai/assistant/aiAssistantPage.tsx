import { AgentPanel } from './agentPanel'
import { assistantDrafts } from '../../../lib/ai/aiPageCache'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AlertTriangle, ArrowDown, ChevronLeft, Copy, Loader2, Lock, MoreHorizontal, Plus, RotateCcw,
  Send, Square, Trash2,
} from 'lucide-react'
import type { Project } from '../../../types'
import { EmptyState, Modal, Select } from '../../common'
import { useMobileBackLayer } from '../../../lib/mobileBackGuard'
import { AiAssistantMark } from '../aiAssistantMark'
import { AiManagementMark } from '../aiManagementMark'
import {
  AiConfigApiError, getAiConfigStatus, listAiConfigs, listAiModels,
  type AiConfigView, type AiModelOption,
} from '../../../lib/ai/configApi'
import { AiApiError } from '../../../lib/ai/apiClient'
import {
  clearAiPageCache, getAiCacheEpoch, getCachedAiConfigs, getCachedAiModels, getCachedChatStatus,
  getCachedConversation, isAiCacheEpochCurrent, setCachedAiConfigs, setCachedAiModels,
  setCachedChatStatus, setCachedConversation,
} from '../../../lib/ai/aiPageCache'
import { buildChatContext } from '../../../lib/ai/chatContext'
import { streamAiChat } from '../../../lib/ai/chat/streamClient'
import {
  clearAiConversation, getAiConversation, patchAiOperationState,
  type AiChatMessageView, type AiChatOperationState,
} from '../../../lib/ai/chat/conversationApi'
import type { AiChatFeature, AiChatUsageView } from '../../../lib/ai/chat/protocol'
import {
  buildWriteCandidate,
  type AiWriteCandidate,
  type AiWriteCandidateStatus,
  type AiWritePermission,
} from '../../../lib/ai/writeOperations'
import {
  buildAiActionCandidate,
  editAiActionCandidate,
  parseAiActionProposal,
  type AiActionCandidate,
  type AiActionEditFields,
  type AiPlanFields,
} from '../../../lib/ai/actions'
import { isAiWriteFailure } from '../../../lib/ai/writeProtocol'
import { AiOperationPreview } from '../aiOperationPreview'
import { AiActionPreview, type AiActionPreviewStatus } from './aiActionPreview'
import { AiPlanPreview } from './aiPlanPreview'
import { AiSchedulePreview } from './aiSchedulePreview'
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
  onBack: () => void
  onApplyWrite: (candidate: AiWriteCandidate) => { ok: boolean; error?: string; cloud?: 'local' | 'pending' }
  onApplyAction: (candidate: AiActionCandidate) => { ok: boolean; error?: string; cloud?: 'local' | 'pending'; resultId?: string }
  activeProjectId?: string
}

type MessageStatus = 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'error'

interface ChatMessage {
  id: string
  serverId?: string | null
  role: 'user' | 'assistant'
  content: string
  status: MessageStatus
  feature?: AiChatFeature
  operation: {
    proposalId?: string
    operation?: unknown
    state?: AiChatOperationState
    appliedAt?: string | null
    resultId?: string | null
  } | null
  usage: (AiChatUsageView & { usageRecorded?: boolean }) | null
  createdAt: string
  errorCode?: string | null
  errorMessage?: string | null
  model?: string | null
  persisted?: boolean
}

const MAX_QUESTION_CHARS = 4_000
const EXAMPLE_QUESTIONS = [
  '今天有哪些任务？',
  '明天有哪些任务？',
  '帮我看看项目进度',
  '把「复习高数」的截止日期改到 12/15',
  '创建一个常驻打卡「洗澡」，没有开始和截止日期',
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

type BuiltOperation =
  | { kind: 'action'; candidate: AiActionCandidate }
  | { kind: 'legacy'; candidate: AiWriteCandidate }
  | { kind: 'error'; error: string }
  | { kind: 'none' }

function buildOperation(
  message: ChatMessage,
  projects: Project[],
  today: string,
  activeProjectId?: string,
): BuiltOperation {
  const stored = message.operation
  if (!stored || !Object.prototype.hasOwnProperty.call(stored, 'operation') || stored.operation == null) {
    return { kind: 'none' }
  }
  const permissions = new Set<AiWritePermission>(['plan:write'])
  const operationId = typeof stored.proposalId === 'string' ? stored.proposalId : undefined
  const parsed = parseAiActionProposal(stored.operation, { today })
  if (parsed.ok) {
    const result = buildAiActionCandidate(projects, parsed.value, {
      permissions,
      activeProjectId,
      now: message.createdAt,
      today,
      ...(operationId ? { operationId } : {}),
    })
    if (isAiWriteFailure(result)) return { kind: 'error', error: result.error }
    return { kind: 'action', candidate: result.value }
  }
  // Messages persisted by A3-4 use the old task-only proposal shape.
  const result = buildWriteCandidate(projects, stored.operation, {
    permissions,
    now: message.createdAt,
    today,
    ...(operationId ? { operationId } : {}),
  })
  if (isAiWriteFailure(result)) return { kind: 'error', error: result.error }
  return { kind: 'legacy', candidate: result.value }
}

function initialOperationStatus(state?: AiChatOperationState): AiActionPreviewStatus {
  if (state === 'applied') return 'applied'
  if (state === 'cancelled') return 'cancelled'
  if (state === 'failed') return 'failed'
  if (state === 'expired') return 'expired'
  return 'preview'
}

function OperationStateNotice({
  state,
  operation,
  operationId,
  onReset,
}: {
  state: AiChatOperationState
  operation: unknown
  operationId?: string
  onReset: () => void
}) {
  const label = state === 'applied' ? '已应用到本地' : state === 'cancelled' ? '已取消，不会写入任何数据。' : state === 'expired' ? '候选已过期' : '操作执行失败'
  const type = operation && typeof operation === 'object' && !Array.isArray(operation)
    ? String((operation as { type?: unknown }).type ?? '')
    : ''
  return <section className="panel ai-op-preview" data-ai-operation-state={state}>
    <div className="ai-op-head">
      <div>
        <div className="eyebrow">OPERATION STATE</div>
        <h3>{label}</h3>
        <p className="ai-op-target">{type || '操作候选'}{operationId ? ` · ${operationId}` : ''}</p>
      </div>
      <span className={`ai-op-badge ${state === 'applied' ? 'ok' : state === 'cancelled' ? '' : 'danger'}`}>{label}</span>
    </div>
    <div className="ai-op-actions"><button type="button" className="secondary-btn small" onClick={onReset}>关闭</button></div>
  </section>
}

function AssistantOperation({
  message,
  projects,
  today,
  activeProjectId,
  writeEnabled,
  onApplyWrite,
  onApplyAction,
  onPersistState,
  onNotify,
}: {
  message: ChatMessage
  projects: Project[]
  today: string
  activeProjectId?: string
  writeEnabled: boolean
  onApplyWrite: AiAssistantPageProps['onApplyWrite']
  onApplyAction: AiAssistantPageProps['onApplyAction']
  onPersistState: (message: ChatMessage, state: AiChatOperationState, resultId?: string) => void
  onNotify: (message: string) => void
}) {
  const [status, setStatus] = useState<AiActionPreviewStatus>(() => initialOperationStatus(message.operation?.state))
  const [cloud, setCloud] = useState<'local' | 'pending' | undefined>(undefined)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const builtRef = useRef<{ key: string; value: BuiltOperation } | null>(null)

  const built = useMemo<BuiltOperation>(() => {
    const stored = message.operation
    const key = `${stored?.proposalId ?? ''}|${message.createdAt}|${today}|${activeProjectId ?? ''}`
    if (builtRef.current && builtRef.current.key === key && builtRef.current.value.kind !== 'error') {
      return builtRef.current.value
    }
    const value = buildOperation(message, projects, today, activeProjectId)
    builtRef.current = { key, value }
    return value
  }, [message.operation, message.createdAt, projects, today, activeProjectId])

  if (dismissed || built.kind === 'none') return null
  const persistedState = message.operation?.state
  if (persistedState && persistedState !== 'pending') {
    return <OperationStateNotice
      state={persistedState}
      operation={message.operation?.operation}
      operationId={message.operation?.proposalId}
      onReset={() => setDismissed(true)}
    />
  }
  if (built.kind === 'error') {
    return <div className="ai-op-empty error" role="alert"><AlertTriangle size={14}/> {built.error}</div>
  }
  if (!writeEnabled) {
    return <div className="ai-op-empty" role="status"><AlertTriangle size={14}/> 当前环境未启用写操作候选。</div>
  }

  function confirm(fields?: AiActionEditFields) {
    if (status === 'applying' || status === 'applied') return
    setStatus('applying')
    setError('')
    let result: { ok: boolean; error?: string; cloud?: 'local' | 'pending'; resultId?: string }
    if (built.kind === 'action') {
      let candidate = built.candidate
      if (fields && candidate.kind !== 'schedule' && !candidate.candidate.type.endsWith('.delete')) {
        const edited = editAiActionCandidate(candidate, fields, projects, {
          permissions: new Set<AiWritePermission>(['plan:write']),
          activeProjectId,
          now: candidate.candidate.createdAt,
          today,
          operationId: candidate.candidate.operationId,
        })
        if (isAiWriteFailure(edited)) {
          setStatus('failed')
          setError(edited.error)
          return
        }
        candidate = edited.value
      }
      result = onApplyAction(candidate)
    } else if (built.kind === 'legacy') {
      result = onApplyWrite(built.candidate)
    } else {
      return
    }
    if (result.ok) {
      setStatus('applied')
      setCloud(result.cloud ?? 'local')
      onPersistState(message, 'applied', result.resultId)
      onNotify(result.cloud === 'pending'
        ? '已应用到本地，云端同步状态见顶部同步指示'
        : '已应用到本地')
    } else {
      setStatus('failed')
      setError(result.error || '写操作应用失败')
      onPersistState(message, 'failed')
    }
  }

  if (built.kind === 'action' && built.candidate.kind === 'schedule') {
    return <AiSchedulePreview
      candidate={built.candidate.candidate}
      status={status}
      error={error}
      cloud={cloud}
      onConfirm={() => confirm()}
      onCancel={() => { setStatus('cancelled'); setError(''); onPersistState(message, 'cancelled') }}
      onReset={() => setDismissed(true)}
    />
  }
  if (built.kind === 'action' && built.candidate.kind === 'plan') {
    return <AiPlanPreview
      candidate={built.candidate.candidate}
      status={status}
      error={error}
      cloud={cloud}
      onConfirm={(plan: AiPlanFields) => confirm({ plan })}
      onCancel={() => { setStatus('cancelled'); setError(''); onPersistState(message, 'cancelled') }}
      onReset={() => setDismissed(true)}
    />
  }
  if (built.kind === 'action' && built.candidate.kind !== 'schedule' && built.candidate.kind !== 'plan') {
    return <AiActionPreview
      candidate={built.candidate}
      status={status}
      error={error}
      cloud={cloud}
      onConfirm={confirm}
      onCancel={() => { setStatus('cancelled'); setError(''); onPersistState(message, 'cancelled') }}
      onReset={() => setDismissed(true)}
    />
  }
  if (built.kind === 'legacy') {
    return <AiOperationPreview
      candidate={built.candidate}
      status={status as AiWriteCandidateStatus}
      error={error}
      cloud={cloud}
      onConfirm={() => confirm()}
      onCancel={() => { setStatus('cancelled'); setError(''); onPersistState(message, 'cancelled') }}
      onReset={() => setDismissed(true)}
    />
  }
  return null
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
  onBack,
  onApplyWrite,
  onApplyAction,
  activeProjectId,
}: AiAssistantPageProps) {
  const cachedConfigs = userId ? getCachedAiConfigs(userId) : null
  const cachedEnabledConfigs = cachedConfigs ? cachedConfigs.filter(config => config.enabled) : null
  const cachedPreferredConfig = cachedEnabledConfigs?.find(config => config.isDefault) ?? cachedEnabledConfigs?.[0] ?? null
  const cachedConversation = userId ? getCachedConversation<ChatMessage>(userId) : null
  const cachedModels = userId && cachedPreferredConfig ? getCachedAiModels(userId, cachedPreferredConfig.id) : null
  const [configs, setConfigs] = useState<AiConfigView[]>(cachedEnabledConfigs ?? [])
  const [configsLoading, setConfigsLoading] = useState(cachedEnabledConfigs === null)
  const [configsError, setConfigsError] = useState('')
  const [serverChatEnabled, setServerChatEnabled] = useState<boolean | null>(() => getCachedChatStatus(userId))
  const [serverWriteEnabled, setServerWriteEnabled] = useState<boolean | null>(null)
  const [configId, setConfigId] = useState(cachedPreferredConfig?.id ?? '')
  const [model, setModel] = useState(cachedPreferredConfig?.defaultModelId ?? '')
  const [models, setModels] = useState<AiModelOption[]>(cachedModels ?? [])
  const [modelsLoading, setModelsLoading] = useState(cachedModels === null && Boolean(cachedPreferredConfig))
  const [messages, setMessages] = useState<ChatMessage[]>(cachedConversation ?? [])
  const [toolsOpen, setToolsOpen] = useState(false)
  useMobileBackLayer(toolsOpen, () => setToolsOpen(false))
  const [conversationLoading, setConversationLoading] = useState(cachedConversation === null)
  const [conversationError, setConversationError] = useState('')
  const [input, setText] = useState(()=>userId?assistantDrafts.get(userId)??'':'')
  function setInput(value:string){
    if(userId){
      if(value)assistantDrafts.set(userId,value)
      else assistantDrafts.delete(userId)
    }
    setText(value)
  }
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [lastQuestion, setLastQuestion] = useState('')
  const [nearBottom, setNearBottom] = useState(true)
  const [agentMode, setAgentMode] = useState(false)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [clearLoading, setClearLoading] = useState(false)
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)
  const threadRef = useRef<HTMLDivElement | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const activeRequestRef = useRef<AbortController | null>(null)
  const localConversationChangedRef = useRef(false)
  const nearBottomRef = useRef(true)
  const composingRef = useRef(false)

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
      setServerWriteEnabled(null)
      setMessages([])
      setConversationError('')
      clearAiPageCache()
      return
    }
    let cancelled = false
    const hadCache = getCachedAiConfigs(userId) !== null
    const accountEpoch = getAiCacheEpoch(userId)
    ;(async () => {
      setConfigsLoading(!hadCache)
      setConfigsError('')
      try {
        const token = await getAccessToken()
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        if (!token) {
          clearAiPageCache(userId)
          setConfigs([])
          setConfigId('')
          setModel('')
          setServerChatEnabled(null)
          setServerWriteEnabled(null)
          setConfigsError('请先登录云端账号')
          return
        }
        const list = await listAiConfigs(token)
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        setCachedAiConfigs(userId, list)
        const enabled = list.filter(config => config.enabled)
        if (!cancelled) {
          setConfigs(enabled)
          const preferred = enabled.find(config => config.isDefault) ?? enabled[0]
          setConfigId(preferred?.id ?? '')
          setModel(preferred?.defaultModelId ?? '')
          if (enabled.length === 0) setConfigsError('没有已启用的 AI 服务，请先到「AI 管理」完成配置。')
        }
        try {
          const status = await getAiConfigStatus(token)
          if (!cancelled && isAiCacheEpochCurrent(accountEpoch)) {
            setCachedChatStatus(userId, status.chatEnabled)
            setServerChatEnabled(status.chatEnabled)
            setServerWriteEnabled(status.writeEnabled)
          }
        } catch {
          if (!cancelled && isAiCacheEpochCurrent(accountEpoch)) {
            setServerChatEnabled(null)
            setServerWriteEnabled(null)
          }
        }
      } catch (error) {
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        const authFailed = error instanceof AiConfigApiError && (error.status === 401 || error.status === 403)
        if (authFailed) {
          clearAiPageCache(userId)
          if (!cancelled) {
            setConfigs([])
            setConfigId('')
            setModel('')
            setServerChatEnabled(null)
            setServerWriteEnabled(null)
          }
        } else if (!hadCache && !cancelled) {
          setConfigs([])
        }
        if (!cancelled) setConfigsError(labErrorMessage(error))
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
      setModelsLoading(false)
      return
    }
    setModel(config.defaultModelId)
    const cached = userId ? getCachedAiModels(userId, configId) : null
    setModels(cached ?? [])
    if (!cloudSession || !configId) return
    let cancelled = false
    const accountEpoch = getAiCacheEpoch(userId)
    ;(async () => {
      setModelsLoading(cached === null)
      try {
        const token = await getAccessToken()
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        if (!token) return
        const list = await listAiModels(configId, token)
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        setCachedAiModels(userId, configId, list)
        setModels(list)
      } catch {
        // Model listing is optional; cached or configured default stays available.
      } finally {
        if (!cancelled) setModelsLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [configId, configs.length])

  useEffect(() => {
    if (!cloudSession || !userId) return
    let cancelled = false
    const cached = getCachedConversation<ChatMessage>(userId)
    const hadCache = cached !== null
    localConversationChangedRef.current = false
    const accountEpoch = getAiCacheEpoch(userId)
    if (cached) setMessages(cached)
    setConversationLoading(!hadCache)
    setConversationError('')
    ;(async () => {
      try {
        const token = await getAccessToken()
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        if (!token) {
          clearAiPageCache(userId)
          setMessages([])
          setConversationError('登录状态已失效，请重新登录后再试。')
          return
        }
        const view = await getAiConversation(token)
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        const next = view.messages.map(fromView)
        if (!localConversationChangedRef.current) {
          setCachedConversation(userId, next)
          setMessages(next)
        }
      } catch (error) {
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        const authFailed = error instanceof AiApiError && (error.status === 401 || error.status === 403)
        if (authFailed) {
          clearAiPageCache(userId)
          if (!cancelled) setMessages([])
        } else if (!hadCache && !cancelled) {
          setMessages([])
        }
        if (!cancelled) setConversationError(labErrorMessage(error))
      } finally {
        if (!cancelled) setConversationLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [cloudSession, userId])

  useEffect(() => {
    if (!userId || !cloudSession) return
    setCachedConversation(userId, messages)
  }, [messages, userId, cloudSession])

  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!viewport) return
    const update = () => setViewportHeight(viewport.height)
    update()
    viewport.addEventListener('resize', update)
    return () => viewport.removeEventListener('resize', update)
  }, [])

  useEffect(() => {
    const element = composerRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`
  }, [input])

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

  function persistOperationState(
    message: ChatMessage,
    state: AiChatOperationState,
    resultId?: string,
  ) {
    localConversationChangedRef.current = true
    const proposalId = message.operation?.proposalId
    const appliedAt = state === 'applied' ? new Date().toISOString() : message.operation?.appliedAt ?? null
    if (!proposalId || !message.serverId) return
    void (async () => {
      try {
        const token = await getAccessToken()
        if (!token) return
        await patchAiOperationState(token, message.serverId as string, proposalId, state, resultId)
        setMessages(prev => prev.map(item => item.id === message.id && item.operation
          ? {
              ...item,
              operation: {
                ...item.operation,
                state,
                appliedAt,
                ...(resultId ? { resultId } : {}),
              },
            }
          : item))
      } catch {
        setSendError('操作已执行，但状态未能保存到会话；刷新后可能仍显示待确认。')
      }
    })()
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
          state: 'pending',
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
        errorMessage: data.message || null,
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
      setSendError('当前环境未启用 AI 聊天，请检查服务端配置。')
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
      feature: 'auto',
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
    localConversationChangedRef.current = true
    setMessages(prev => [...prev, userMessage, assistantMessage])
    const controller = new AbortController()
    activeRequestRef.current = controller
    try {
      await streamAiChat(token, question, built.context, {
        providerConfigId: configId,
        ...(model ? { model } : {}),
        feature: 'auto',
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
    localConversationChangedRef.current = true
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
    localConversationChangedRef.current = true
    setClearLoading(true)
    try {
      if (sending) stopGeneration()
      const token = await getAccessToken()
      if (!token) throw new Error('登录状态已失效，请重新登录后再试。')
      await clearAiConversation(token)
      setMessages([])
      setInput('')
      setCachedConversation(userId, [])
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
    return <div className="ai-assistant-page ai-assistant-login-page" data-ai-assistant>
      <section className="panel ai-settings-login">
        <div className="ai-login-icon"><Lock size={18}/></div>
        <div><b>需要登录云端账号</b><small>AI 助手使用真实 Supabase 登录和已配置的 AI 服务；对话历史只保存在你自己的账号下。</small></div>
        <button type="button" className="primary-btn small" onClick={onLogin}>登录账号</button>
      </section>
    </div>
  }

  return <div className="ai-assistant-page" style={style} data-ai-assistant>
    <header className="ai-assistant-head">
      <button type="button" className="icon-btn ai-assistant-back" onClick={onBack} aria-label="返回">
        <ChevronLeft size={20}/>
      </button>
      <div className="ai-assistant-title">
        <div className="eyebrow">AI ASSISTANT</div>
        <h1><span className="ai-assistant-title-mark"><AiAssistantMark size={18}/></span>AI 助手</h1>
        <p>直接提问或描述操作：普通问题由模型回答，数据查询使用真实任务；业务操作只生成候选，确认后才执行。</p>
      </div>
      <div className="ai-assistant-toolbar">
        <button
          type="button"
          className="icon-btn ai-assistant-tools-toggle"
          aria-label="设置"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen(value => !value)}
        >
          <MoreHorizontal size={18}/>
        </button>
        <div className={`ai-assistant-tools ${toolsOpen ? 'open' : ''}`}>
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
          <span className={`ai-assistant-status ${serverChatEnabled === true ? 'ok' : serverChatEnabled === false ? 'off' : 'unknown'}`}>
            {configsLoading || modelsLoading ? <Loader2 size={12} className="ai-spinner"/> : null}
            {serverChatEnabled === true ? '服务端已启用' : serverChatEnabled === false ? '服务端未启用' : '服务端状态未知'}
          </span>
          <button type="button" className="secondary-btn small" onClick={() => setConfirmClearOpen(true)} disabled={agentMode || (messages.length === 0 && !sending && !conversationError)}>
            <Plus size={14}/> 新建会话
          </button>
        </div>
      </div>
    </header>

    {configsError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>{configsError}</span>
      <button type="button" className="text-btn" onClick={onOpenAiSettings}><AiManagementMark size={13}/> 去 AI 管理</button>
    </div>}
    {serverChatEnabled === false && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>当前环境未启用 AI 聊天，请检查服务端配置。</span>
    </div>}
    {conversationError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>会话历史读取失败：{conversationError}</span>
    </div>}

    {agentMode ? <AgentPanel key={JSON.stringify([userId, configId, model])} projects={projects} today={today}
      userId={userId} configId={configId} model={model} token={getAccessToken} close={() => setAgentMode(false)}/> : <>
    <section className="ai-assistant-thread" ref={threadRef} onScroll={handleThreadScroll} aria-live="polite">
      {conversationLoading
        ? <div className="ai-assistant-loading"><Loader2 size={16} className="ai-spinner"/> 正在读取会话…</div>
        : messages.length === 0
          ? <div className="ai-assistant-empty">
              <EmptyState icon={<AiAssistantMark size={20}/>} title="开始和 AI 助手对话" desc="问一个关于今天、项目或统计的问题；也可以直接描述要创建或修改的任务。"/>
              <div className="ai-assistant-examples">
                {EXAMPLE_QUESTIONS.map(question => <button key={question} type="button" className="ai-assistant-example" onClick={() => setInput(question)}>{question}</button>)}
              </div>
            </div>
          : messages.map((message, index) => <div key={message.id} className={`ai-assistant-message ${message.role} ${message.status}`}>
              {message.role === 'assistant' && <div className="ai-assistant-message-head"><AiAssistantMark size={13}/> <b>AI 助手</b>{message.model && <span>{message.model}</span>}</div>}
              <div className="ai-assistant-bubble">
                {message.role === 'user'
                  ? <p className="ai-assistant-user-text">{message.content}</p>
                  : message.content
                    ? <AiMarkdown content={message.content}/>
                    : message.status === 'streaming'
                      ? <span className="ai-assistant-generating"><Loader2 size={14} className="ai-spinner"/> 正在生成…</span>
                      : message.operation?.operation != null
                        ? <span className="muted-paragraph">已生成操作候选，请检查下方卡片并确认。</span>
                        : message.status === 'error'
                          ? <span className="muted-paragraph">{message.errorMessage || '生成失败，请稍后重试。'}</span>
                          : <span className="muted-paragraph">没有文本回答。</span>}
                {message.status === 'streaming' && message.content && <span className="ai-stream-cursor" aria-hidden="true"/>}
              </div>
              {message.role === 'assistant' && message.operation && <AssistantOperation
                message={message}
                projects={projects}
                today={today}
                activeProjectId={activeProjectId}
                writeEnabled={writeEnabled && serverWriteEnabled === true}
                onApplyWrite={onApplyWrite}
                onApplyAction={onApplyAction}
                onPersistState={persistOperationState}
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
      <button type="button" className="text-btn agent-entry" disabled={sending || !configId || serverChatEnabled === false} onClick={() => setAgentMode(true)}>Agent · 只读分析</button>
      <form className="ai-assistant-composer" onSubmit={submit}>
        <div className="ai-assistant-composer-row">
          <textarea
            ref={composerRef}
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
            rows={1}
            placeholder={sending ? '正在生成…' : '问任务、项目，或描述要改的内容'}
            disabled={sending}
            aria-label="AI 助手输入框"
          />
          {sending
            ? <button type="button" className="secondary-btn" onClick={stopGeneration} aria-label="停止生成"><Square size={14}/></button>
            : <button type="submit" className="primary-btn" disabled={!input.trim() || !configId || serverChatEnabled === false} aria-label="发送"><Send size={15}/></button>}
        </div>
        <div className="ai-assistant-composer-actions">
          <small>{input.length}/{MAX_QUESTION_CHARS} · Enter 发送</small>
        </div>
      </form>
      <p className="ai-assistant-hint">对话会保存到当前账号；任务操作只生成候选，确认后仍走现有校验和 updateProjects。新建会话不会回滚已执行的操作。</p>
    </div>

    </>}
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
