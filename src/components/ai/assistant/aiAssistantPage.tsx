import { ReadAgent, type AgentReply } from '../../../lib/ai/agent/runtime'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { projectTaskRefs, readProjects } from '../../../lib/ai/commands/selectors'
import { createCommandContext } from '../../../lib/ai/commands'
import { aiRequestJson } from '../../../lib/ai/apiClient'
import { ThinkingDots, AgentProgress, agentSnapshot, autoRoute, type AgentSnapshot } from './agentPanel'
import { assistantDrafts } from '../../../lib/ai/aiPageCache'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AlertTriangle, ArrowDown, ChevronLeft, Copy, Loader2, Lock, MoreHorizontal, Plus, RotateCcw,
  Send, Square, Trash2, Sparkles, SlidersHorizontal, ChartNoAxesCombined, CalendarDays, ListChecks,
} from 'lucide-react'
import type { Project } from '../../../types'
import { Modal, Select } from '../../common'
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
  agent?: AgentSnapshot
  analysis?: boolean
  persisted?: boolean
}

const MAX_QUESTION_CHARS = 4_000
const EXAMPLE_QUESTIONS = [
  { icon: ChartNoAxesCombined, title: '项目诊断', text: '结合逾期任务和剩余工作量，分析哪个项目最需要关注。' },
  { icon: CalendarDays, title: '今天先做什么', text: '结合今天的日程和截止日期，建议我优先做哪些任务？' },
  { icon: ListChecks, title: '一周复盘', text: '对比最近两周的完成情况和专注时间，给我三条建议。' },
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

  function confirm(fields?: AiActionEditFields, checkin?: 'daily' | 'weekdays') {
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
      if (candidate.kind === 'plan' && checkin) candidate = { ...candidate, candidate: { ...candidate.candidate, checkin } }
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
      onConfirm={(plan: AiPlanFields, checkin) => confirm({ plan }, checkin)}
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
  const [mode, setMode] = useState<'auto' | 'agent' | 'chat'>('auto')
  const [options, setOptions] = useState(false)
  const [native, setNative] = useState(true)
  const [budget, setBudget] = useState('')
  const generation = useRef<number | null>(null)
  const [deferral, setDeferral] = useState<{ days: number; ids: string[] } | null>(null)
  const [learning, setLearning] = useState('')
  const [dismissedQuestion, setDismissedQuestion] = useState('')
  const lastReply = messages[messages.length - 1]
  const previousGoal = messages[messages.length - 2]?.content ?? ''
  const followupGoal = mode === 'auto' && !sending && lastReply?.role === 'assistant' &&
    lastReply.status === 'complete' && !lastReply.operation && !lastReply.analysis && dismissedQuestion !== lastReply.id &&
    /学习项目|学习计划/.test(previousGoal) && /补充|需要确认|请确认|学习周期|[？?]/.test(lastReply.content)
    ? previousGoal : ''
  const learningGoal = learning || followupGoal
  const choosingDuration = !!followupGoal || learning.includes('补充要求：')
  function closeLearning() {
    setLearning('')
    setDismissedQuestion(lastReply?.id ?? '')
  }
  const [clarifying, setClarifying] = useState(false)
  const pending = useRef<ReadAgent | null>(null)
  const analyzing = useRef(false)
  useEffect(() => {
    pending.current = null
    setClarifying(false)
    if (analyzing.current) activeRequestRef.current?.abort()
  }, [projects, today, configId, model, cloudSession])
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
        const next = view.messages.map((item, index) => ({
          ...fromView(item), analysis: !!view.messages[index - 1]?.clientMessageId?.startsWith('agent-'),
        }))
        if (!localConversationChangedRef.current) {
          generation.current = view.conversation.generation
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
        setSendError('操作状态未能保存到会话，刷新后可能仍显示待确认。')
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

  function chooseDeferral(id: string) {
    if (!deferral) return
    const ref = projectTaskRefs(readProjects({ projects }, false)).find(r => r.task.id === id)
    const due = ref && dateToDayNumber(ref.task.dueDate)
    if (!ref || due == null) { setSendError('该任务没有有效截止日期，请直接指定新日期。'); return }
    setDeferral(null)
    setSendError('')
    setInput('把项目「' + ref.project.title + '」阶段「' + ref.stage.title + '」中任务「' + ref.task.title +
      '」的截止日期改到' + dateFromDayNumber(due + deferral.days))
    composerRef.current?.focus()
  }

  async function sendQuestion(text = input) {
    let question = text.trim()
    if (!question || sending || conversationLoading || clearLoading) return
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
    const cancel = /^(算了[，,]?)?(不改了|取消|不用了|停止|结束追问|算了)[。！!]*$/.test(question)
    const approve = /^(就按(刚才|之前|上面)的方案来|确认执行|执行吧|同意执行|确认写入|批准执行)[。！!]*$/.test(question)
    if (cancel && (pending.current || learningGoal || deferral)) {
      setDeferral(null)
      pending.current = null
      closeLearning()
      setClarifying(false)
      setInput('')
      onNotify('已结束追问')
      return
    }
    if (mode === 'auto' && !pending.current && !learning && (approve || cancel)) {
      const target = messages.slice().reverse().find(m => m.operation?.proposalId && m.operation.state === 'pending')
      if (target) {
        setInput('')
        if (cancel) {
          patchAssistant(target.id, { operation: { ...target.operation, state: 'cancelled' } })
          persistOperationState(target, 'cancelled')
        }
        else {
          document.getElementById('assistant-' + target.id)?.scrollIntoView({ block: 'center' })
          onNotify('请核对方案，在预览卡片上确认执行')
        }
        return
      }
    }
    if (mode === 'auto' && !pending.current && !learning && /^(请|帮我|请帮我|给我)*(创建|新建|制定|做|生成)(一个|个)?学习(项目|计划)[。！!]*$/.test(question)) {
      setLearning(question)
      setInput('')
      composerRef.current?.focus()
      return
    }
    const shift = question.match(/^(?:请|帮我)?(?:把|将)?(?:刚才|上面|之前)?(?:的)?第([一二三四五六七八九]|[1-9])个任务(?:的截止日期)?(?:延期|推迟|延后|往后挪)([一二三四五六七八九十]|[1-9]\d?)天[。！!]*$/)
    if (mode === 'auto' && !pending.current && !learning && shift) {
      const number = (v: string) => Number(v) || '一二三四五六七八九十'.indexOf(v) + 1
      const reply = messages.slice().reverse().find(m => m.role === 'assistant' && m.status === 'complete')?.content ?? ''
      const lines = reply.split('\n').filter(line => /^\s*(?:[-*•]|\d+[.)、])\s*/.test(line))
      const line = lines[number(shift[1]) - 1] ?? ''
      const refs = projectTaskRefs(readProjects({ projects }, false)).filter(r => r.task.status !== 'done' && r.task.title)
      const mentioned = refs.filter(r => line.includes(r.task.title))
      const candidates = mentioned.length ? mentioned : refs.filter(r => reply.includes(r.task.title))
      if (!candidates.length) { setSendError('无法从上一条回答定位任务，请输入具体任务名称。'); return }
      setDeferral({ days: number(shift[2]), ids: candidates.map(r => r.task.id) })
      setInput('')
      return
    }
    if (deferral) {
      const index = question.match(/^第?([一二三四五六七八九]|[1-9])个?$/)?.[1]
      if (index) {
        const id = deferral.ids[(Number(index) || '一二三四五六七八九'.indexOf(index) + 1) - 1]
        if (id) chooseDeferral(id)
        else setSendError('请从当前列表选择任务。')
        return
      }
      setDeferral(null)
    }
    if (learningGoal && (!followupGoal || !/^(取消|分析|查询|帮我创建|新建|修改|删除|把)/.test(question))) {
      if (!choosingDuration && !/(持续|周期|截止|[0-9一二三四五六七八九十两]+\s*(周|个月|天))/.test(question)) {
        setLearning(learningGoal + '，补充要求：' + question)
        setInput('')
        return
      }
      question = learningGoal + '，补充要求：' + question
    }
    if (question.length > MAX_QUESTION_CHARS) { setSendError('补充后内容过长，请精简。'); return }
    const epoch = getAiCacheEpoch(userId)
    const token = await getAccessToken()
    if (!isAiCacheEpochCurrent(epoch)) return
    if (!token) { setSendError('登录状态已失效，请重新登录后再试。'); return }

    if (activeRequestRef.current || clearLoading) return
    const route = learningGoal ? 'stream' : autoRoute(question, !!messages[messages.length - 1]?.analysis)
    const useAgent = mode === 'agent' || (mode === 'auto' && (pending.current || route !== 'stream'))
    setLearning('')
    setClarifying(false)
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
      if (useAgent) {
        const guard = () => {
          controller.signal.throwIfAborted()
          if (!isAiCacheEpochCurrent(epoch)) throw new Error('账号状态已改变。')
        }
        const recent = messages.filter(m => m.status === 'complete' && !m.operation && m.content)
          .slice(-6).map(m => [m.role, m.content.slice(0, 320)])
        analyzing.current = true
        if (generation.current == null) {
          const current = await getAiConversation(token)
          guard()
          generation.current = current.conversation.generation
        }
        const run = pending.current ?? new ReadAgent(createCommandContext(projects, { today, permissions: ['plan:read'] }),
          native, budget ? Number(budget) : undefined, JSON.stringify(recent), mode === 'auto' && route === 'semantic')
        pending.current = null
        let persisted = false
        const timer = setTimeout(() => { controller.abort(); setSendError('分析超时，请缩小问题范围。') }, 120000)
        try {
          const answer = await run.run(question, async (steps, useNative) => {
            const result = await aiRequestJson<AgentReply>('/chat', token, {}, {
              method: 'POST', signal: controller.signal,
              headers: { 'X-PlanFlow-Mode': 'agent-read', 'X-PlanFlow-Tools': useNative ? 'native' : 'json' },
              body: JSON.stringify({ providerConfigId: configId, model: model || undefined, messages: steps,
                agentTurn: { question, generation: generation.current, canFinish: run.canFinish, canChat: run.canChat, summarize: run.summarizing, risk: run.risk },
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, maxOutputTokens: 1800 }),
            })
            persisted = result.persisted === true
            return result
          }, guard, () => patchAssistant(assistantId, { analysis: true, agent: agentSnapshot(run) }))
          guard()
          if (run.waiting) {
            pending.current = run
            setClarifying(true)
          }
          patchAssistant(assistantId, { status: 'complete', content: answer, ...(run.risk ? { model: '本地计算' } : {}), analysis: !run.direct, agent: run.direct ? undefined : agentSnapshot(run), persisted })
        } finally {
          clearTimeout(timer)
        }
        return
      }
      const built = buildChatContext(projects, question, { today })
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
        const message = useAgent && error instanceof Error ? error.message : labErrorMessage(error)
        patchAssistant(assistantId, { status: 'error', errorMessage: message, errorCode: code || 'stream_error' })
        if (!useAgent) setSendError(message)
      }
    } finally {
      if (activeRequestRef.current === controller) {
        analyzing.current = false
        activeRequestRef.current = null
        setSending(false)
      }
    }
  }

  function stopGeneration() {
    analyzing.current = false
    pending.current = null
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
      const cleared = await clearAiConversation(token)
      setLearning('')
      setDeferral(null)
      setClarifying(false)
      generation.current = cleared.generation
      pending.current = null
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
        <p>直接提问即可分析项目和日程。修改任务前，我会先请你确认。</p>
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
          <label>服务
            <Select value={configId} onChange={event => setConfigId(event.target.value)} disabled={configsLoading || configs.length === 0}>
              {configs.map(config => <option key={config.id} value={config.id}>{configLabel(config)}</option>)}
            </Select>
          </label>
          <label>模型
            <Select value={model} onChange={event => setModel(event.target.value)} disabled={!configId || availableModels.length === 0}>
              {availableModels.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </Select>
          </label>
          <span className={`ai-assistant-status ${serverChatEnabled === true ? 'ok' : serverChatEnabled === false ? 'off' : 'unknown'}`}>
            {configsLoading || modelsLoading ? <Loader2 size={12} className="ai-spinner"/> : null}
            {serverChatEnabled === true ? '服务端已启用' : serverChatEnabled === false ? '服务端未启用' : '服务端状态未知'}
          </span>
          <button type="button" className="secondary-btn small" onClick={() => setConfirmClearOpen(true)} disabled={messages.length === 0 && !sending && !conversationError}>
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

    <section className="ai-assistant-thread" ref={threadRef} onScroll={handleThreadScroll} aria-live="polite">
      {conversationLoading
        ? <div className="ai-assistant-loading"><Loader2 size={16} className="ai-spinner"/> 正在读取会话…</div>
        : messages.length === 0
          ? <div className="ai-assistant-empty">
              <div className="agent-welcome"><AiAssistantMark size={32}/><h2>今天想推进什么？</h2>
                <p>告诉我你的目标，或从下面选一个问题。</p></div>
              <div className="agent-starters">
                {EXAMPLE_QUESTIONS.map(({ icon: Icon, title, text }) => <button key={title} type="button"
                  onClick={() => { setInput(text); composerRef.current?.focus() }}><Icon size={18}/><b>{title}</b><span>{text}</span></button>)}
              </div>
            </div>
          : messages.map((message, index) => <div key={message.id} id={`assistant-${message.id}`} className={`ai-assistant-message ${message.role} ${message.status}`}>
              {message.role === 'assistant' && <div className="ai-assistant-message-head"><AiAssistantMark size={13}/> <b>{message.analysis ? 'PlanFlow Agent' : 'AI 助手'}</b>{message.model && <span>{message.model}</span>}</div>}
              {message.agent && <AgentProgress answered={index < messages.length - 1} data={message.agent} running={message.status === 'streaming'}/>}
              <div className="ai-assistant-bubble">
                {message.role === 'user'
                  ? <p className="ai-assistant-user-text">{message.content}</p>
                  : message.content
                    ? <AiMarkdown content={message.content}/>
                    : message.status === 'streaming'
                      ? <span className="ai-assistant-generating">{!message.agent && <ThinkingDots/>} {message.agent ? '正在整理结果…' : '正在思考…'}</span>
                      : message.operation?.operation != null
                        ? <span className="muted-paragraph">已生成操作候选，请检查下方卡片并确认。</span>
                        : message.status === 'error'
                          ? <span className="muted-paragraph">{message.errorMessage || '生成失败，请稍后重试。'}</span>
                          : <span className="muted-paragraph">没有文本回答。</span>}
                {message.status === 'streaming' && message.content && <span className="ai-stream-cursor" aria-hidden="true"/>}
              </div>
              {clarifying && pending.current && index === messages.length - 1 && message.agent?.waiting &&
                <div className="agent-choices">
                  {message.agent.choices.map(choice => <button key={choice} type="button" onClick={() => void sendQuestion(choice)}>{choice}</button>)}
                  <button type="button" onClick={() => void sendQuestion('结束追问')}>结束追问</button>
                </div>}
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
                {message.status === 'error' && !message.errorMessage && <span className="warning">{message.errorCode || '生成失败'}</span>}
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
      {deferral && <div className="agent-clarify">
        <b>请核对要延期 {deferral.days} 天的任务</b>
        <small>选择后填入输入框，发送后生成预览。</small>
        <div className="agent-choices">{projectTaskRefs(readProjects({ projects }, false)).filter(r => deferral.ids.includes(r.task.id)).map(({ project, stage, task }) =>
          <button key={task.id} type="button" onClick={() => chooseDeferral(task.id)}>{project.title} / {stage.title} · {task.title}（{task.dueDate || '无截止日期'}）</button>)}
          <button type="button" onClick={() => setDeferral(null)}>取消</button></div>
      </div>}
      {learningGoal && <div className="agent-clarify">
        <b>{choosingDuration ? '选一个周期生成学习项目预览' : '想学什么？每天能投入多久？'}</b>
        <small>{choosingDuration ? learningGoal + '。从今天开始，按阶段拆分任务。可在预览中选择是否打卡。也可输入自定义要求。' : '点击选项继续，或在下方输入学习目标、可用时间和休息日。'}</small>
        <div className="agent-choices">{(choosingDuration ? ['4 周', '8 周', '12 周'] :
          ['Python 入门，每天 1 小时，周末休息', '英语六级，每天 2 小时，周末休息']).map(v =>
          <button type="button" key={v} onClick={() => void sendQuestion(choosingDuration
            ? '从今天（' + today + '）开始，持续 ' + v + '。创建学习项目，按常规学习路径分阶段拆解为任务，遵守上述工时和休息日，直接生成项目预览。'
            : v)}>{v}</button>)}
          <button type="button" onClick={closeLearning}>取消</button></div>
      </div>}
        <div className="agent-controls">
          <div role="group" aria-label="回答方式">
            {(['auto','agent','chat'] as const).map((id, i) => <button type="button" key={id} disabled={sending}
              aria-pressed={mode === id} onClick={() => { if (mode !== id) { pending.current = null; setClarifying(false); setLearning(''); setDeferral(null); setMode(id) } }}>
              {i === 0 && <Sparkles size={13}/>}{['自动','深度分析','普通对话'][i]}</button>)}
          </div>
          <button type="button" aria-label="分析选项" title="分析选项" onClick={() => setOptions(true)}><SlidersHorizontal size={16}/></button>
        </div>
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
            placeholder={sending ? '正在生成…' : learningGoal ? choosingDuration ? '也可以指定开始日期、周期和学习范围' : '例如：零基础，想学 Python，每天一小时' : pending.current ? '补充信息，继续分析…' : mode === 'agent' ? '输入分析目标，仅读取数据…' : '问项目进度、分析工时，或描述要改的内容'}
            disabled={sending}
            aria-label="AI 助手输入框"
          />
          {sending
            ? <button type="button" className="secondary-btn" onClick={stopGeneration} aria-label="停止生成"><Square size={14}/></button>
            : <button type="submit" className="primary-btn" disabled={conversationLoading || clearLoading || !input.trim() || !configId || serverChatEnabled === false} aria-label="发送"><Send size={15}/></button>}
        </div>
        <div className="ai-assistant-composer-actions">
          <small>{input.length}/{MAX_QUESTION_CHARS} · Enter 发送</small>
        </div>
      </form>
      <p className="ai-assistant-hint">对话保存在当前账号。分析按轮计费，修改任务前会请你确认。</p>
    </div>

    {options && <Modal title="分析设置" onClose={() => setOptions(false)}>
      <div className="agent-settings">
        <p>自动模式会根据问题调用只读工具。深度分析最多 8 轮，按轮计费。普通对话保留任务操作预览。</p>
        <label>工具调用<Select aria-label="工具调用" value={native ? 'native' : 'json'} onChange={e => setNative(e.target.value === 'native')}>
          <option value="native">原生优先</option><option value="json">JSON 兼容</option></Select></label>
        <label>费用提醒（元）<input type="number" min="0.01" step="0.01" placeholder="不限" value={budget} onChange={e => setBudget(e.target.value)}/></label>
        <small>设置对新分析生效。每轮结束后检查，达到额度或价格未知时停止后续调用，单轮可能超额。</small>
        <button className="primary-btn" onClick={() => setOptions(false)}>完成</button>
      </div></Modal>}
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
