import {loadWeekDefaults,saveWeekDefaults} from '../../../lib/ai/agent/preferences'
import { reviseItem, transferSuggestion } from '../../../lib/ai/agent/reviseItem'
import { turnUsage, type AiChatStreamUsage } from '../../../lib/ai/chat/protocol'
import { actionGoal, scheduleDetails, scheduleShortfalls, scheduleRanges, scheduleSuggestion, nextAction, stageContext, type NextStep } from '../../../lib/ai/agent/nextAction'
import { rankRisk, riskRows } from '../../../lib/ai/agent/risk'
import { reviseTaskBatch, suggestTaskBatch } from '../../../lib/ai/agent/nextAction'
import { TaskBatchPreview } from './taskBatchPreview'
import type { StageOptions } from '../../../lib/ai/actions/stageSchedule'
import { memoryCommand, type MemoryCommand, loadPreferences, savePreferences, type PlanningPreferences } from '../../../lib/ai/agent/preferences'
import { MemoryPreview, PreferenceEditor } from './planningPreferences'
import { StagePlanPreview } from './stagePlanPreview'
import { parseStagePlan, type StagePlan } from '../../../lib/ai/actions/protocol'
import { buildStagePlan, buildTaskBatch } from '../../../lib/ai/actions/candidate'
import { parseTaskBatch, type TaskBatch, type AiActionProposal } from '../../../lib/ai/actions/protocol'
import { checkinReminderEdit, isScheduleRequest } from '../../../lib/ai/intent'
import { getPlanMeta } from '../../../lib/meta'
import { AgentFlow } from '../../../lib/ai/agent/flow'
import { clarification, goalSummary, newTopic, planInput, planPrompt, resolveReference, type ReferenceChoice } from '../../../lib/ai/agent/clarification'
import { IntentResolver } from '../../../lib/ai/agent/intentResolver'
import { AgentQueryCache, ReadAgent, type AgentReply, compactHistory } from '../../../lib/ai/agent/runtime'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { projectTaskRefs, readProjects } from '../../../lib/ai/commands/selectors'
import { createCommandContext } from '../../../lib/ai/commands'
import { aiRequestJson } from '../../../lib/ai/apiClient'
import { ThinkingDots, AgentProgress, agentSnapshot, autoRoute, type AgentSnapshot } from './agentPanel'
import { planningChanges, revisePlanning, selectPlanningMatches, startPlanning, type PlanningSession } from '../../../lib/ai/agent/planningSession'
import { planningSessions, assistantDrafts } from '../../../lib/ai/aiPageCache'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AlertTriangle, ArrowDown, ChevronLeft, Check, Copy, Loader2, Lock, MoreHorizontal, Plus, RotateCcw,
  Send, Square, Trash2, Sparkles, SlidersHorizontal, ChartNoAxesCombined, CalendarDays, ListChecks,
} from 'lucide-react'
import type { Project } from '../../../types'
import { Modal, Select } from '../../common'
import { IntentReview } from './intentReview'
import { localDateTimeString } from '../../../date'
import { assessPlanning, queryScope, planFromQuery } from '../../../lib/ai/agent/planningAdvice'
import { clockLabel } from '../../../lib/ai/agent/scheduleDay'
import { afterTaskPlan } from '../../../lib/ai/agent/releaseSimulation'
import { conversationalPlan, parseCompoundPlan, type PlanningIntent } from '../../../lib/ai/agent/compoundPlan'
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

import {WeekSetup} from './weekSetup'
import type {WeekOptions} from '../../../lib/ai/agent/week'
import { collaborate, supervise, weekIntent } from '../../../lib/ai/agent/supervisor'
interface AiAssistantPageProps {
  onApplyDay: import('../../../lib/ai/agent/dayCandidate').ApplyDay
  initialPrompt?:string
  onWorkCommand:(text:string)=>boolean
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

async function timedRead<T>(endpoint: string, request: Promise<T>): Promise<T> {
  if (!import.meta.env.DEV) return request
  const start = performance.now()
  let code = 'ok'
  try {
    return await request
  } catch (error) {
    code = error instanceof AiApiError || error instanceof AiConfigApiError ? error.code || 'error' : 'error'
    throw error
  } finally {
    console.debug('[AI] read', { endpoint, ms: Math.round(performance.now() - start), code })
  }
}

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
  weekTargets?:Record<string,number>
  weekDraft?:AiActionProposal
  diagnostic?:string
  retryText?: string
  scheduleScope?: NextStep['taskRefs']
  retryStep?: NextStep
  model?: string | null
  team?: {role:string;result:string}[]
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
    errorMessage: message.errorCode === 'invalid_ai_output_length' ? '模型输出达到长度上限，未生成预览。请减少任务数量或分批排程。'
      : message.errorCode === 'invalid_ai_output' ? '模型返回的操作未通过校验，未生成预览。请重新选择目标后再试。' : undefined,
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
  const expansion = parseStagePlan(stored.operation)
  if (expansion && operationId && Number.isFinite(Date.parse(message.createdAt))) {
    return { kind: 'action', candidate: buildStagePlan(expansion, projects, operationId, message.createdAt) }
  }
  const batch = parseTaskBatch(stored.operation)
  if (batch && operationId && Number.isFinite(Date.parse(message.createdAt))) {
    return { kind: 'action', candidate: buildTaskBatch(batch, projects, operationId, message.createdAt) }
  }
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
  drafts, sending, onReview, preferences,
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
  onReview?: (step: NextStep) => void
  preferences?: PlanningPreferences
  drafts: Map<string, AiActionProposal[]>
  sending: boolean
  message: ChatMessage
  projects: Project[]
  today: string
  activeProjectId?: string
  writeEnabled: boolean | null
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
  if (writeEnabled === null) return <div className="ai-op-empty" role="status">尚未确认写操作权限，请检查服务端状态。</div>
  if (!writeEnabled) {
    return <div className="ai-op-empty" role="status"><AlertTriangle size={14}/> 当前环境未启用写操作候选。</div>
  }

  function confirm(fields?: AiActionEditFields, checkin?: 'daily' | 'weekdays', actions?: AiActionProposal[], tasks?: StagePlan['tasks'], options?: StageOptions) {
    if (status === 'applying' || status === 'applied') return
    setStatus('applying')
    setError('')
    let result: { ok: boolean; error?: string; cloud?: 'local' | 'pending'; resultId?: string }
    if (built.kind === 'action') {
      let candidate = built.candidate
      if (candidate.kind === 'batch' && actions) candidate = { ...candidate, candidate: { ...candidate.candidate, actions } }
      if (candidate.kind === 'expansion' && tasks) candidate = { ...candidate, candidate: { ...candidate.candidate, tasks, options } }
      if (fields && candidate.kind !== 'expansion' && candidate.kind !== 'batch' && candidate.kind !== 'schedule' && !candidate.candidate.type.endsWith('.delete')) {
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

  if (built.kind === 'action' && built.candidate.kind === 'expansion') {
    const { projectId, stageId, operationId } = built.candidate.candidate
    return <StagePlanPreview preferences={preferences} sending={sending} feedback={message.retryStep?.review?.feedback}
      onReview={onReview && (feedback => onReview({ goal: 'expand', projectId, stageId,
        schedule: feedback.options.schedule, review: { proposalId: operationId, feedback } }))}
      plan={built.candidate.candidate} projects={projects} today={today} status={status} error={error}
      autoSchedule={message.retryStep?.schedule === true}
      onConfirm={(tasks, options) => confirm(undefined, undefined, undefined, tasks, options)}
      onCancel={() => { setStatus('cancelled'); onPersistState(message, 'cancelled') }}/>
  }
  if (built.kind === 'action' && built.candidate.kind === 'batch') {
    return <TaskBatchPreview drafts={drafts} messageId={message.id} sending={sending} projects={projects} batch={built.candidate.candidate} status={status} error={error}
      onConfirm={actions => confirm(undefined, undefined, actions)}
      onCancel={() => { setStatus('cancelled'); setError(''); onPersistState(message, 'cancelled') }}/>
  }
  if (built.kind === 'action' && built.candidate.kind === 'schedule') {
    const plan = built.candidate.candidate
    return <AiSchedulePreview targets={message.weekTargets} projects={projects} readOnly={!!message.weekDraft} breaks={preferences?.breaks}
      shortfalls={message.scheduleScope && status === 'preview' ? scheduleShortfalls(projects, message.scheduleScope, plan.date, plan.blocks,today) : []}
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
  if (built.kind === 'action' && built.candidate.kind !== 'expansion' && built.candidate.kind !== 'batch' && built.candidate.kind !== 'schedule' && built.candidate.kind !== 'plan') {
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

function CopyMessage({content,answer=false}:{content:string;answer?:boolean}){
  const [state,setState]=useState<'idle'|'copied'|'manual'>('idle')
  const label=answer?'复制回答':'复制消息'
  useEffect(()=>{
    if(state!=='copied') return
    const timer=window.setTimeout(()=>setState('idle'),1800)
    return ()=>window.clearTimeout(timer)
  },[state])
  async function copy(){
    try{
      await navigator.clipboard.writeText(content)
      setState('copied')
    }catch{
      setState('manual')
    }
  }
  return <>
    <button type="button" className="text-btn message-copy" onClick={()=>void copy()} aria-label={label}>
      {state==='copied'?<Check size={12}/>:<Copy size={12}/>}
      <span aria-live="polite">{state==='copied'?'已复制':label}</span>
    </button>
    {state==='manual'&&<div className="manual-copy">
      <span role="status">无法访问剪贴板，请手动复制下方原文。</span>
      <textarea readOnly aria-label="手动复制原文" value={content} onFocus={event=>event.currentTarget.select()}/>
      <button type="button" className="text-btn" onClick={()=>setState('idle')}>收起</button>
    </div>}
  </>
}

export function AiAssistantPage({
  onApplyDay,
  initialPrompt,
  onWorkCommand,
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
  const [historyRetry, setHistoryRetry] = useState(0)
  const [statusRetry, setStatusRetry] = useState(0)
  const [statusFailed, setStatusFailed] = useState(false)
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
  const [input, setText] = useState(()=>userId?assistantDrafts.get(userId)??initialPrompt??'':'')
  function setInput(value:string){
    if(userId){
      if(value)assistantDrafts.set(userId,value)
      else assistantDrafts.delete(userId)
    }
    setText(value)
  }
  const [sending, setSending] = useState(false)
  const [weekQuestion,setWeekQuestion]=useState('')
  const [compound,setCompound]=useState<PlanningIntent>()
  const [scheduleResult,setScheduleResult]=useState<{owner:string;date:string;rows:string[];removed:number}>()
  const reviewKey=useRef(0)
  const reviewDraft=useRef<PlanningSession|null>(null)
  const reviewOnOpen=useRef(false)
  function openPlanning(plan:PlanningIntent,review=false){
    setScheduleResult(undefined)
    reviewKey.current++
    reviewOnOpen.current=review
    setCompound(plan)
  }

  const lastWeek=useRef<WeekOptions>()
  const expertCache=useRef(new Map<string,AgentReply>())
  const weekRetry=useRef<{key:string;id:string}>()
  const [sendError, setSendError] = useState('')
  const [lastQuestion, setLastQuestion] = useState('')
  const [nearBottom, setNearBottom] = useState(true)
  const [mode, setMode] = useState<'auto' | 'agent' | 'chat'>('auto')
  const [memory, setMemory] = useState<MemoryCommand>()
  const [preferences, setPreferences] = useState(() => loadPreferences(userId))
  const [options, setOptions] = useState(false)
  const [native, setNative] = useState(true)
  const [budget, setBudget] = useState('')
  const generation = useRef<number | null>(null)
  const [nextStep, setNextStep] = useState<NextStep>()
  const nextMenu = nextStep && nextAction(projects, today, nextStep, preferences)
  const canSchedule = writeEnabled && serverWriteEnabled === true
  const canSuggest = mode === 'auto' && canSchedule
  const [deferral, setDeferral] = useState<{ days: number; ids: string[] } | null>(null)
  const [references, setReferences] = useState<(ReferenceChoice & { proposalId?: string })[]>([])
  const cacheEpoch = getAiCacheEpoch(userId)
  const intentResolver=useMemo(()=>new IntentResolver(),[userId,configId,model,today,cacheEpoch.all,cacheEpoch.user])
  useEffect(()=>{expertCache.current.clear();weekRetry.current=undefined;lastWeek.current=undefined;setScheduleResult(undefined);setCompound(undefined);setWeekQuestion('')},[userId,cacheEpoch.all,cacheEpoch.user])
  const queryCache = useMemo(() => new AgentQueryCache(projects), [projects, today, userId, cloudSession, preferences, cacheEpoch.all, cacheEpoch.user])
  const [flow] = useState(() => new AgentFlow())
  const [, renderFlow] = useState(0)
  const planning=userId&&cloudSession?planningSessions.get(userId):undefined
  const [planningClock,setPlanningClock]=useState(()=>localDateTimeString())
  useEffect(()=>{
    if(!planning) return
    setPlanningClock(localDateTimeString())
    const timer=window.setInterval(()=>setPlanningClock(localDateTimeString()),15000)
    return ()=>window.clearInterval(timer)
  },[planning])
  const dataChanges=useMemo(()=>planning?planningChanges(planning,projects):[],[planning,projects])
  const assessment=useMemo(()=>planning&&mode==='auto'?assessPlanning(planning.plan,projects,preferences,planningClock):undefined,
    [planning,projects,preferences,planningClock,mode])
  const needsDate=planning?.plan.conversational&&!planning.plan.scope.date&&assessment?.advice.step==='scope'
  const pendingMatch=assessment?.advice.step==='match'&&assessment.advice.index!==undefined
    ?assessment.matches[assessment.advice.index]:undefined
  function savePlanning(value?:PlanningSession){
    if(!userId || !isAiCacheEpochCurrent(cacheEpoch)) return
    if(value) planningSessions.set(userId,value)
    else {planningSessions.delete(userId);intentResolver.clear()}
    reviewOnOpen.current=false
    setCompound(undefined)
    renderFlow(n=>n+1)
  }
  const draft = flow.draft
  const prompt = draft && clarification(draft)
  function resetFlow() {
    flow.reset()
    setNextStep(undefined)
    setReferences([])
    setDeferral(null)
    renderFlow(n => n + 1)
  }
  useEffect(() => {
    setReferences([])
    if (flow.reader || flow.reading) stopGeneration()
  }, [projects, today])
  useEffect(() => {
    if (flow.busy) stopGeneration()
    resetFlow()
  }, [configId, model, cloudSession, userId])
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [clearLoading, setClearLoading] = useState(false)
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)
  const threadRef = useRef<HTMLDivElement | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const localConversationChangedRef = useRef(false)
  const nearBottomRef = useRef(true)
  const composingRef = useRef(false)

  useEffect(() => () => flow.reset(), [flow, userId])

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
        setStatusFailed(false)
        setServerWriteEnabled(null)
        void timedRead('status', getAiConfigStatus(token)).then(status => {
          if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
          setCachedChatStatus(userId, status.chatEnabled)
          setServerChatEnabled(status.chatEnabled)
          setServerWriteEnabled(status.writeEnabled)
        }).catch(() => {
          if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
          setServerChatEnabled(null)
          setServerWriteEnabled(null)
          setStatusFailed(true)
        })
        const list = await timedRead('configs', listAiConfigs(token))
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
  }, [cloudSession, userId, statusRetry])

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
        const view = await timedRead('conversation', getAiConversation(token))
        if (cancelled || !isAiCacheEpochCurrent(accountEpoch)) return
        const scopes = new Map(cached?.flatMap(m => m.operation?.proposalId && m.scheduleScope
          ? [[m.operation.proposalId, m.scheduleScope] as const] : []))
        const next = view.messages.map((item, index) => ({
          scheduleScope: item.operation?.state === 'pending' && item.operation.proposalId
            ? scopes.get(item.operation.proposalId) : undefined,
          ...fromView(item), analysis: !!view.messages[index - 1]?.clientMessageId?.startsWith('agent-'),
        }))
        if (!localConversationChangedRef.current) {
          if (generation.current !== view.conversation.generation) queryCache.clear()
          const saved=planningSessions.get(userId)
          if(saved?.generation===null) planningSessions.set(userId,{...saved,generation:view.conversation.generation})
          else if(saved && saved.generation!==view.conversation.generation) savePlanning()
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
  }, [cloudSession, userId, historyRetry])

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

  useEffect(()=>{
    if(!planning&&!compound&&!scheduleResult) return
    const frame=requestAnimationFrame(scrollToBottom)
    return ()=>cancelAnimationFrame(frame)
  },[planning,compound,scheduleResult])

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

  const batchDrafts = useRef(new Map<string, AiActionProposal[]>())
  const applyingCheckins = useRef(new Map<string, Promise<void>>())
  function persistOperationState(
    message: ChatMessage,
    state: AiChatOperationState,
    resultId?: string,
  ) {
    localConversationChangedRef.current = true
    const proposalId = message.operation?.proposalId
    if (state === 'applied' || state === 'cancelled') flow.resolve(proposalId, state === 'applied')
    const appliedAt = state === 'applied' ? new Date().toISOString() : message.operation?.appliedAt ?? null
    if (!proposalId || !message.serverId) return
    const appliedCheckin = state === 'applied' && resultId && (message.operation?.operation as {type?: string})?.type?.startsWith('checkin_task.')
    if (state === 'applied' && resultId) patchAssistant(message.id, { operation: { ...message.operation, state, appliedAt, resultId } })
    const saving = (async () => {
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
    if (appliedCheckin) {
      applyingCheckins.current.set(proposalId, saving)
      void saving.finally(() => applyingCheckins.current.delete(proposalId))
    }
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

  function checkinDraft(question: string) {
    if (mode !== 'auto' || flow.reader || draft || !/(开始|起止|结束|截止|日期|月底|提醒|自己考虑|你决定|你来定|自行决定|你来安排)/.test(question)) return
    if (/删除|新建|生成一个|创建|项目|普通任务|哪些|查询|算了|另一个/.test(question)) return
    for (const message of messages.slice(-7).reverse()) {
      if (message.role !== 'assistant') continue
      if (!message.operation) {
        if (message.analysis || !/日期|开始|结束|提醒|时间/.test(message.content)) return
        continue
      }
      const stored = message.operation
      const action = stored.operation as { type?: string; changes?: { title?: string } } | null
      if (!stored.proposalId) return
      if (checkinReminderEdit(question) && (action?.type === 'checkin_task.create' || action?.type === 'checkin_task.update')
        && (stored.state === 'applied' || stored.state === 'pending')) return message
      if (stored.state !== 'pending' || action?.type !== 'checkin_task.create') return
      const title = action.changes?.title
      if (!title || (/打卡|「|」/.test(question) && !question.includes(title) && !/这个打卡|该打卡|提醒打卡/.test(question))) return
      return message
    }
  }

  function commitPreferences(value?: PlanningPreferences, shares?:Record<string,number>) {
    if (!userId) return
    try {
      if(shares){
        const saved=loadWeekDefaults(userId)
        saveWeekDefaults(userId,{weights:shares,cap:saved?.cap??0,reserve:saved?.reserve??15})
      }
      savePreferences(userId, value)
      lastWeek.current=undefined
      setPreferences(value)
      setOptions(false)
      setMemory(undefined)
      onNotify(value ? '已保存规划记忆' : '已清除规划记忆')
    } catch { onNotify('浏览器无法保存偏好，请检查存储权限') }
  }

  async function sendQuestion(text = input, selectedProposal?: string, selectedStep?: NextStep, options?:WeekOptions, skipExtraction=false) {
    let question = text.trim()
    if ((!question && !selectedStep) || flow.busy || sending || conversationLoading || clearLoading) return
    if (!cloudSession || !userId) { onLogin(); return }
    setScheduleResult(undefined)
    if (!selectedStep && !selectedProposal) {
      if (!skipExtraction && mode==='auto' && !options && !draft && !nextStep && !weekIntent(question) && question.length<=MAX_QUESTION_CHARS) {
        const planning=compound?reviewDraft.current:(userId?planningSessions.get(userId):undefined)
        const active=compound&&planning?assessPlanning(planning.plan,projects,preferences,localDateTimeString()):assessment
        if(planning){
          if(/^(?:算了|取消|结束规划|取消规划|不改了|不用了|结束追问)[。！!]*$/.test(question)){
            savePlanning();setInput('');setSendError('');onNotify('已结束本次规划');return
          }
          if(/^(?:完全重新来|全部重新来|从头开始|重新开始规划)$/.test(question)){
            savePlanning();setInput('');setSendError('');onNotify('已清除规划草稿，请输入新的安排');return
          }
          const saveDay=/^(?:请)?(?:帮我)?(?:放到|加入|放进|添加到)(?:今日|今天的?|每日)计划(?:里面|里)?[。！!]*$/.test(question)
          if(saveDay&&!question.includes('每日')&&planning.plan.scope.date!==today){
            setSendError('当前草稿日期不是今天，请先核对日期。');return
          }
          if(saveDay||/^(?:生成候选|核对全部变更|确认全部|确认执行|确认写入|就按这个来|执行吧|生成时间表|继续规划)[。！!]*$/.test(question)){
            openPlanning(planning.plan,!planningChanges(planning,projects).length&&active?.advice.step==='ready'&&!/继续规划|生成时间表/.test(question));setInput('');setSendError('');return
          }
          const revised=revisePlanning(planning,question,projects,today,active)
          if(revised){
            savePlanning(revised)
            if(!revised.plan.conversational&&!revised.clarification) openPlanning(revised.plan)
            setInput('')
            setSendError('')
            return
          }
        }
        const relative=afterTaskPlan(question,today,projects)??conversationalPlan(question,today)
        if(typeof relative==='string'){setSendError(relative);return}
        if(relative){resetFlow();savePlanning(startPlanning(relative,projects,generation.current));setSendError('');setInput('');return}
        const plan=parseCompoundPlan(question,today)
        if(plan){openPlanning(plan);setInput('');setSendError('');return}
      }
      if(compound) setCompound(undefined)
      if (writeEnabled && text === input && onWorkCommand(question)) { setInput(''); setSendError(''); return }
      const current = loadPreferences(userId)
      const command = memoryCommand(question, current)
      if (command?.kind === 'help') { setSendError(command.message); return }
      if (command) {
        setPreferences(current)
        setMemory(command)
        setInput('')
        setSendError('')
        return
      }
    }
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
    if (cancel && (nextStep || flow.reader || draft || deferral || references.length)) {
      resetFlow()
      setInput('')
      setSendError('')
      onNotify('已结束追问')
      return
    }
    setReferences([])
    const lastReply = messages[messages.length - 1]
    // A failed revision leaves the last successful preview in force.
    const latestComplete = messages.slice().reverse().find(m => m.role === 'assistant' && m.status === 'complete')
    const queryRefs = flow.reader ? [...flow.reader.taskRefs.values()]
      : latestComplete?.agent?.taskRefs ?? latestComplete?.scheduleScope
    const scheduleSource = latestComplete?.operation?.state === 'pending' && latestComplete.operation.proposalId ? latestComplete : undefined
    const weekly=mode==='auto'&&!selectedStep&&weekIntent(question)
    if(weekly&&!canSuggest){ setSendError('周排程需要启用写入预览，请检查服务端状态。');return }
    if(weekly&&!options){setWeekQuestion(question);return}
    const team=weekly?supervise(projects,today,question,preferences,options):undefined
    if(team?.error){setInput(question);setSendError(team.error);return}
    if(team?.action) resetFlow()
    const schedule = !team && writeEnabled && !selectedStep && !draft && !nextStep
      ? scheduleSuggestion(projects, today, question, scheduleSource?.operation?.operation,
        queryRefs ?? [], preferences) : undefined
    if (schedule && serverWriteEnabled !== true) {
      setSendError(serverWriteEnabled === false ? '服务端未启用写操作候选。' : '尚未确认写操作权限，请检查服务端状态。')
      return
    }
    if (schedule && 'error' in schedule) { setSendError(schedule.error); return }
    if (schedule?.revised && (!scheduleSource || !(Date.now() - Date.parse(scheduleSource.createdAt) <= 600000))) {
      setSendError('原排程预览已过期，请重新安排。')
      return
    }
    const followTasks = scheduleDetails(question, today, true)
    const tomorrowRequest = actionGoal(question, '') === 'tomorrow'
    if (writeEnabled && serverWriteEnabled === null && (followTasks || tomorrowRequest || isScheduleRequest(question))) {
      setSendError('尚未确认写操作权限，请检查服务端状态。')
      return
    }
    const scheduling = !team && canSchedule && (selectedStep?.goal === 'tomorrow' || nextStep?.goal === 'tomorrow' || tomorrowRequest || followTasks)
    const allowBatch = !team && !schedule && !scheduling && canSuggest && !flow.reader && !draft && !selectedStep && !nextStep
    const pendingBatch = allowBatch && lastReply?.role === 'assistant' && lastReply.status === 'complete' &&
      lastReply.operation?.state === 'pending' && lastReply.operation.proposalId ? parseTaskBatch(lastReply.operation.operation) : null
    const revision = pendingBatch ? reviseTaskBatch(projects, today, question, batchDrafts.current.get(lastReply.id) ?? pendingBatch.actions) : undefined
    if (revision && Date.now() - Date.parse(lastReply.createdAt) > 600000) {
      setSendError('批量预览已过期，请重新指定任务范围。')
      return
    }
    const batch = revision ?? (allowBatch ? suggestTaskBatch(projects, today, question) : undefined)
    if (typeof batch === 'string') { setSendError(batch); return }
    if (batch && !batch.actions.length) { setSendError('没有符合条件的未完成任务。'); return }
    const transfer = allowBatch && !batch ? transferSuggestion(projects,question,lastReply?.operation ?? undefined) : undefined
    if (typeof transfer === 'string') { setSendError(transfer); return }
    const item = !transfer && allowBatch && !batch && lastReply?.role === 'assistant' && lastReply.status === 'complete' && lastReply.operation?.proposalId
      ? reviseItem(projects, today, question, lastReply.operation) : undefined
    if (typeof item === 'string') { setSendError(item); return }
    if (item && lastReply.operation?.state === 'pending' && Date.now()-Date.parse(lastReply.createdAt)>600000) {
      setSendError('原预览已过期，请重新指定任务或重要日。')
      return
    }
    let scheduleScope = schedule?.revised ? scheduleSource?.scheduleScope : schedule?.scheduleScope
    let suggestedAction: AiActionProposal | TaskBatch | undefined = team?.action ?? schedule?.action ?? transfer ?? item ?? batch
    const priorAnalysis = lastReply?.role === 'assistant' && !lastReply.operation && lastReply.status === 'complete' ? lastReply.content : ''
    const goal = !suggestedAction && !selectedStep && !followTasks && canSuggest && !flow.reader && !draft ? actionGoal(question, priorAnalysis) : undefined
    let step = selectedStep
    if (scheduling && !selectedStep && !nextStep && !schedule && !draft) {
      const refs = queryRefs
      if (followTasks && !refs?.length) { setSendError('请重新查询或指定要安排的任务。'); return }
      step = { goal: 'tomorrow', ...followTasks, taskRefs: followTasks ? refs : undefined }
    }
    if (goal && !nextStep) {
      const active = readProjects({ projects }, false)
      const mentioned = active.filter(p => p.title && priorAnalysis.includes(p.title))
      const top = goal === 'risk' ? rankRisk(riskRows(createCommandContext(projects, { today, permissions: ['plan:read'] })), today)?.[0] : undefined
      const specific = goal === 'risk' && !/最危险|风险最高/.test(question)
      const focus = specific && mentioned.length === 1 ? mentioned
        : top ? active.filter(p => p.title === top.sourceTitle) : (goal === 'extend' || goal === 'expand') ? mentioned : []
      step = { goal, ...(goal === 'expand' && /排程|安排时间/.test(question) ? {schedule:true} : {}), projectId: focus.length === 1 ? focus[0].id : undefined }
      const previousQuestion = messages[messages.length - 2]?.content ?? ''
      if (goal === 'tomorrow' && priorAnalysis && previousQuestion.includes('明天') && !/今天|后天|昨天|周[一二三四五六日天]|或|休息|排除|除外|不要|不能|\d{4}-\d\d-\d\d/.test(previousQuestion)) {
        step.window = scheduleRanges(previousQuestion).window || undefined
      }
    }
    if (!team && !batch && !step && nextStep && (canSuggest || scheduling)) {
      const details = nextStep.goal === 'tomorrow' && scheduleDetails(question, today)
      const choices = nextMenu && 'choices' in nextMenu ? nextMenu.choices : []
      const ordinal = question.match(/^第?([1-9一二三四五六七八九])(?:个|项)?$/)?.[1]
      const matches = choices.filter(item => item.label === question || (question.length >= 2 && item.label.includes(' · ' + question + ' · ')))
      const choice = ordinal ? choices['123456789一二三四五六七八九'.indexOf(ordinal) % 9] : matches.length === 1 ? matches[0] : undefined
      const relative = question.match(/^(?:改到|延期到|延到)?(今天|明天|后天)$/)?.[1]
      if (choice) step = choice.step
      else if (details) step = { ...nextStep, ...details }
      else if (nextStep.taskId && relative) step = { ...nextStep, date: dateFromDayNumber(dateToDayNumber(today)! + ['今天','明天','后天'].indexOf(relative)) }
      else if (nextStep.taskId && /^\d{4}-\d\d-\d\d$/.test(question)) step = { ...nextStep, date: question }
      else if (!newTopic(question) && !approve && !/^(谢谢|你好|算了)/.test(question)) {
        setSendError('请从上方选择，或输入日期、时间段。可取消后换个问题。')
        return
      }
    }
    if (selectedStep && !canSuggest && !scheduling) { setSendError('当前环境未启用写入预览。'); return }
    const reviewSource = step?.review ? messages.find(m => m.operation?.proposalId === step?.review?.proposalId) : undefined
    if (step?.review) {
      const source = parseStagePlan(reviewSource?.operation?.operation)
      if (!source || source.projectId !== step.projectId || source.stageId !== step.stageId ||
          reviewSource?.operation?.state !== 'pending' || Date.now() - Date.parse(reviewSource.createdAt) > 600000) {
        setSendError('原阶段方案已失效，请重新规划。')
        return
      }
    }
    if (step && (canSuggest || scheduling)) {
      const result = nextAction(projects, today, step, preferences)
      setSendError('')
      if ('choices' in result) {
        resetFlow()
        setNextStep(step)
        setInput('')
        return
      }
      scheduleScope = result.scheduleScope
      suggestedAction = result.action
      question = result.question
    }
    setNextStep(undefined)
    if (!suggestedAction && !step && mode === 'auto' && lastReply?.role === 'assistant' && lastReply.status === 'complete' && !flow.reader) {
      const choices = resolveReference(question, lastReply.content, readProjects({ projects }, false))
      if (choices.length > 1) {
        resetFlow()
        setReferences(choices)
        setInput('')
        return
      }
      if (choices.length === 1) question = choices[0].question
    }
    const switching = mode === 'auto' && (newTopic(question) || /项目「|任务「|^算了[，,]|打卡.*提醒|提醒.*打卡/.test(question)) && !flow.reader?.choices.includes(question)
    if (switching && (flow.reader || draft)) resetFlow()
    if (mode === 'auto' && !flow.reader && !draft && (approve || cancel)) {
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
    const shift = question.match(/^(?:请|帮我)?(?:把|将)?(?:刚才|上面|之前)?(?:的)?第([一二三四五六七八九]|[1-9])个任务(?:的截止日期)?(?:延期|推迟|延后|往后挪)([一二三四五六七八九十]|[1-9]\d?)天[。！!]*$/)
    if (mode === 'auto' && !flow.reader && shift) {
      resetFlow()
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
    const revise = /^(?:那|还是|请|把)?(?:每天|每日|周末|持续|改为|改成|改学|换成|目标改为|主题改为|从.+开始|周期|调整为|不休息|下周一开始|明天开始|截止到)/.test(question)
    const prior = step || suggestedAction || switching ? undefined : draft ?? (revise ? flow.priorPlan : undefined)
    const reminder = mode === 'auto' && checkinReminderEdit(question)
    const checkin = step || suggestedAction ? undefined : selectedProposal && reminder
      ? messages.find(m => m.operation?.proposalId === selectedProposal && m.operation.state === 'pending')
      : checkinDraft(question)
    if (reminder && !checkin && !draft && (!flow.reader || selectedProposal)) {
      const choices = messages.slice(-40).reverse().flatMap(message => {
        const stored = message.operation
        const action = stored?.operation as { type?: string; changes?: { title?: string } } | null
        if (stored?.state !== 'pending' || !stored.proposalId || action?.type !== 'checkin_task.create' || !action.changes?.title) return []
        const minutes = (Date.now() - Date.parse(message.createdAt)) / 60000
        if (minutes > 10) return []
        return [{ label: '待创建 · ' + action.changes.title, question, proposalId: stored.proposalId }]
      })
      if (choices.length) {
        setReferences(choices)
        setSendError('')
      } else {
        setSendError('要给哪个任务或打卡设置提醒？请补充名称，例如「给招聘网站每日浏览打卡设置每天早上8点提醒」。')
      }
      return
    }
    const appliedId = checkin?.operation?.state === 'applied' ? checkin.operation.resultId : undefined
    if (checkin?.operation?.state === 'applied' && (!appliedId || !getPlanMeta([...projects]).checkinTasks.some(item => item.id === appliedId))) {
      setSendError('未找到刚才应用的打卡，请指定打卡名称。')
      return
    }
    const previousPreview = revision || item ? lastReply : checkin ?? (prior && flow.previewId ? messages.find(m => m.operation?.proposalId === flow.previewId) : undefined)
    const plan = !suggestedAction && !step && mode === 'auto' && !flow.reader ? planInput(question, today, prior) : undefined
    if (plan) {
      if (goalSummary(plan).length > MAX_QUESTION_CHARS - 100) { setSendError('补充后内容过长，请精简。'); return }
      if (!clarification(plan)) {
        plan.start ||= today
        question = planPrompt(plan, today)
      }
    }
    const planStep = plan && clarification(plan)
      ? !plan.subject ? 'subject' : !plan.hours ? 'hours' : !plan.duration ? 'duration' : 'start'
      : undefined
    if (question.length > MAX_QUESTION_CHARS) { setSendError('补充后内容过长，请精简。'); return }
    const epoch = getAiCacheEpoch(userId)
    const scheduleStream = suggestedAction?.type === 'schedule.plan' || (canSchedule && !draft && isScheduleRequest(question))
    const route = scheduleStream ? 'stream' : mode === 'agent' || flow.reader ? 'analysis' : mode === 'chat' || plan || checkin || step || suggestedAction ? 'stream'
      : autoRoute(question, !switching && !!messages[messages.length - 1]?.analysis)
    const useAgent = route !== 'stream'
    if (!prior && flow.previewId) flow.reset()
    if (scheduleStream && flow.reader) flow.reset()
    const turn = flow.begin(question, route, plan)
    const { controller } = turn
    setSending(true)
    const requestStart=performance.now()
    let token
    try {
      token = await getAccessToken()
      if (!token || !isAiCacheEpochCurrent(epoch)) throw new Error('登录状态已失效，请重新登录后再试。')
      if (!flow.connected(turn)) return
    } catch (error) {
      if (flow.owns(turn)) {
        flow.finish(turn, 'failed')
        setSending(false)
        setSendError(labErrorMessage(error))
      }
      return
    }
    let outcome: 'complete' | 'cancelled' | 'failed' = 'failed'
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
      team:team?.trace,
      weekDraft:team?.action,
      weekTargets:team?.action?options?.weights:undefined,
      retryText: flow.retryText(turn),
      scheduleScope,
      retryStep: step,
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
    nearBottomRef.current = true
    setNearBottom(true)
    localConversationChangedRef.current = true
    setMessages(prev => [...prev.map(m=>team?.action&&m.weekDraft&&m.status==='error'?{...m,weekDraft:undefined}:m), userMessage, assistantMessage])
    try {
      if (useAgent) {
        const guard = () => {
          controller.signal.throwIfAborted()
          if (!isAiCacheEpochCurrent(epoch)) throw new Error('账号状态已改变。')
        }
        const recent = switching||turn.reader?[]:compactHistory(messages)

        if (generation.current == null) {
          const current = await timedRead('conversation', getAiConversation(token))
          guard()
          generation.current = current.conversation.generation
        }
        const run = turn.reader ?? new ReadAgent(createCommandContext(projects, { today, permissions: ['plan:read'] }),
          native, budget ? Number(budget) : undefined, JSON.stringify(recent), mode === 'auto' && route === 'semantic')
        run.cache = queryCache
        run.preferences = preferences
        turn.reader = run
        let usage: AiChatStreamUsage | undefined
        let persisted = false
        const timer = setTimeout(() => { controller.abort(); setSendError('分析超时，请缩小问题范围。') }, 120000)
        try {
          const answer = await run.run(question, async (steps, useNative) => {
            const started = performance.now()
            const result = await aiRequestJson<AgentReply>('/chat', token, {}, {
              method: 'POST', signal: controller.signal,
              headers: { 'X-PlanFlow-Mode': 'agent-read', 'X-PlanFlow-Tools': useNative ? 'native' : 'json' },
              body: JSON.stringify({ providerConfigId: configId, model: model || undefined, messages: steps,
                agentTurn: { previousUsage: usage, question, generation: generation.current, canFinish: run.canFinish, canChat: run.canChat, summarize: run.summarizing, risk: run.risk },
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, maxOutputTokens: 1800 }),
            }).catch(error => {
              if (import.meta.env.DEV) console.debug('[AI] Agent request failed', {
                round: run.rounds, ms: Math.round(performance.now() - started), code: error instanceof AiApiError ? error.code : 'unknown',
              })
              throw error
            })
            if (import.meta.env.DEV) console.debug('[AI] Agent', { round: run.rounds, ms: Math.round(performance.now() - started),
              chars: steps.reduce((n, m) => n + m.content.length, 0), tools: run.trace.length, cacheHits: run.cacheHits, usage: result.usage })
            usage = run.risk ? turnUsage() : turnUsage(usage, result)
            patchAssistant(assistantId, { usage })
            persisted = result.persisted === true
            return result
          }, guard, () => patchAssistant(assistantId, { analysis: true, agent: agentSnapshot(run) }))
          guard()
          if(run.failedRequest) usage=turnUsage(usage,{usage:{totalTokens:null},costCny:null,usageRecorded:false})
          if (run.partialAnswer && !persisted) {
            const saved = await aiRequestJson<{ persisted: boolean }>('/chat', token, {}, {
              method:'POST', signal:controller.signal, headers:{ 'X-PlanFlow-Mode':'agent-read' },
              body:JSON.stringify({ agentTurn:{ question, generation:generation.current, partialAnswer:answer, previousUsage:usage } }),
            }).catch(() => null)
            guard()
            persisted = saved?.persisted === true
          }
          outcome = 'complete'
          patchAssistant(assistantId, { status: 'complete', content: answer, usage: usage ?? (run.risk ? turnUsage() : null), ...(run.risk ? { model: '本地计算' } : {}), analysis: !run.direct, agent: run.direct ? undefined : agentSnapshot(run), persisted })
        } finally {
          clearTimeout(timer)
        }
        return
      }
      if (checkin?.operation?.proposalId) {
        await applyingCheckins.current.get(checkin.operation.proposalId)
        controller.signal.throwIfAborted()
      }
      const context = step?.goal === 'extend' || step?.goal === 'expand' ? stageContext(projects, step, preferences) : suggestedAction || planStep || (checkin && checkinReminderEdit(question)) ? null : buildChatContext(projects, checkin ? '创建打卡，' + question : question, { today, breaks: preferences?.breaks }).context
      let reviewed: { event: string; data: unknown } | undefined
      if(team?.action && options?.expert && team.context.tasks.length){
        const refined=await collaborate(team,controller.signal,async(expert,content,signal)=>{
          const response=await aiRequestJson<AgentReply>('/chat',token,{timeoutMs:15000},{
          method:'POST',signal,headers:{'X-PlanFlow-Mode':'agent-read','X-PlanFlow-Expert':expert},
          body:JSON.stringify({providerConfigId:configId,model:model||undefined,messages:[{role:'user',content}],maxOutputTokens:220})
          })
          return response
        },rows=>{if(flow.connected(turn)&&isAiCacheEpochCurrent(epoch)) patchAssistant(assistantId,{team:rows})},expertCache.current,JSON.stringify([configId,model,epoch]))
        if(!flow.connected(turn)||!isAiCacheEpochCurrent(epoch)) return
        if(refined){suggestedAction=refined;patchAssistant(assistantId,{weekDraft:refined})}
      }
      if(team?.action){
        const key=JSON.stringify([question,suggestedAction])
        if(weekRetry.current?.key!==key) weekRetry.current={key,id:crypto.randomUUID()}
      }
      await streamAiChat(token, question, context, {
        clientMessageId:team?.action?weekRetry.current?.id:undefined,
        planStep,
        suggestedAction,
        taskDestination: (step?.goal === 'extend' || step?.goal === 'expand') && step.projectId && step.stageId ? { projectId: step.projectId, stageId: step.stageId, ...(step.goal === 'expand' ? { expand: true } : {}) } : undefined,
        reviseCheckin: checkin?.operation?.proposalId,
        appliedCheckinId: appliedId ?? undefined,
        providerConfigId: configId,
        ...(model ? { model } : {}),
        feature: 'auto',
        signal: controller.signal,
        onEvent: event => {
          if (controller.signal.aborted) return
          if (event.event === 'operation') {
            if(team?.action) patchAssistant(assistantId,{weekDraft:undefined})
            const data = event.data as { proposalId?: string; operation?: { type?: string } }
            if (schedule?.revised && scheduleSource?.operation) {
              if (!data.proposalId || data.proposalId === scheduleSource.operation.proposalId || data.operation?.type !== 'schedule.plan') throw new Error('排程更新失败，已保留原预览。')
              reviewed = event
              return
            }
            if (reviewSource?.operation) {
              const replacement = parseStagePlan(data.operation)
              if (!data.proposalId || data.proposalId === reviewSource.operation.proposalId ||
                  !replacement || replacement.projectId !== step?.projectId || replacement.stageId !== step.stageId) {
                throw new Error('复核结果与原阶段不一致')
              }
              reviewed = event
              return
            }
            turn.proposal = data.proposalId
            if (data.operation?.type === (item ? item.type : revision ? 'task.batch' : checkin ? (checkin.operation?.operation as {type?: string})?.type : 'plan.create') && data.proposalId && previousPreview?.operation?.state === 'pending'
              && (item || revision || checkin || flow.previewId === previousPreview.operation.proposalId) && previousPreview.operation.proposalId !== data.proposalId) {
              patchAssistant(previousPreview.id, { operation: { ...previousPreview.operation, state: 'cancelled' } })
              persistOperationState(previousPreview, 'cancelled')
            }
          }
          if (!planStep && event.event === 'answer') turn.response += (event.data as { delta?: string }).delta ?? ''
          if (event.event === 'done') {
            if(team?.action) weekRetry.current=undefined
            const replaced = schedule?.revised ? scheduleSource : reviewSource
            if (schedule?.revised && (!reviewed || (event.data as { persisted?: boolean }).persisted !== true)) throw new Error('新排程未确认保存，已保留原预览。')
            if (reviewed && replaced?.operation) {
              turn.proposal = (reviewed.data as { proposalId: string }).proposalId
              handleStreamEvent(assistantId, reviewed)
              patchAssistant(replaced.id, { operation: { ...replaced.operation, state: 'cancelled' } })
              persistOperationState(replaced, 'cancelled')
            }
            outcome = 'complete'
          }
          if (event.event === 'error') {
            outcome = 'failed'
            const code=(event.data as {code?:string}).code??'stream_error'
            patchAssistant(assistantId,{diagnostic:'服务端响应 · '+code+' · '+Math.round(performance.now()-requestStart)+'ms'})
          }
          handleStreamEvent(assistantId, event)
        },
      })
    } catch (error) {
      if (!flow.owns(turn)) return
      outcome = controller.signal.aborted ? 'cancelled' : 'failed'
      const code = error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
      if (controller.signal.aborted || code === 'aborted') {
        patchAssistant(assistantId, { status: 'cancelled', errorCode: 'provider_aborted' })
      } else {
        const raw=useAgent && error instanceof Error ? error.message : labErrorMessage(error)
        const message=code==='network_error'||/failed to fetch|load failed|networkerror/i.test(raw)
          ? navigator.onLine?'无法连接 AI 服务，请检查网络后重试。':'当前离线，请联网后重试。':raw
        const diagnostic=['阶段 '+(team?'保存周计划候选':'对话请求'),'错误 '+(code||'unknown'),'耗时 '+Math.round(performance.now()-requestStart)+'ms',
          navigator.onLine?'浏览器在线':'浏览器离线',matchMedia('(display-mode: standalone)').matches?'PWA':'浏览器',team?weekRetry.current?.id:''].filter(Boolean).join(' · ')
        if(team?.action && !useAgent){
          patchAssistant(assistantId,{diagnostic,usage:turnUsage(),errorMessage:message})
        }else patchAssistant(assistantId,{diagnostic})
        patchAssistant(assistantId, { status: 'error', errorMessage: message, errorCode: code || 'stream_error' })
        if (!useAgent && !team) setSendError(message)
      }
    } finally {
      if (flow.owns(turn)) {
        flow.finish(turn, outcome)
        if (planStep && plan && flow.phase === 'complete') {
          flow.ask(plan)
          requestAnimationFrame(() => composerRef.current?.focus())
        }
        setSending(false)
      }
    }
  }

  function stopGeneration() {
    resetFlow()
    localConversationChangedRef.current = true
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
      resetFlow()
      queryCache.clear()
      savePlanning()
      setScheduleResult(undefined)
      generation.current = cleared.generation
      expertCache.current.clear()
      weekRetry.current=undefined
      lastWeek.current=undefined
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

  const suggestedScope=queryScope(previousUserContent(messages.length),today)
  return <div className="ai-assistant-page" style={style} data-ai-assistant>
    {weekQuestion&&<WeekSetup userId={userId} projects={projects} today={today} question={weekQuestion} preferences={preferences} last={lastWeek.current} close={()=>setWeekQuestion('')} confirm={o=>{
      lastWeek.current=o;setWeekQuestion('');void sendQuestion(weekQuestion,undefined,undefined,o)
    }}/>}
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
          {statusFailed && <button type="button" className="text-btn" disabled={sending} onClick={() => { setSendError(''); setStatusRetry(n => n + 1) }}>权限获取失败，重试</button>}
          <button type="button" className="secondary-btn small" onClick={() => setConfirmClearOpen(true)} disabled={!planning && messages.length === 0 && !sending && !conversationError}>
            <Plus size={14}/> 新建会话
          </button>
        </div>
      </div>
    </header>

    {configsError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>{configsError}</span>
      <button type="button" className="text-btn" disabled={configsLoading || sending} onClick={() => setStatusRetry(n => n + 1)}>重试</button>
      <button type="button" className="text-btn" onClick={onOpenAiSettings}><AiManagementMark size={13}/> 去 AI 管理</button>
    </div>}
    {serverChatEnabled === false && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>当前环境未启用 AI 聊天，请检查服务端配置。</span>
    </div>}
    {conversationError && <div className="ai-list-error" role="alert">
      <AlertTriangle size={14}/><span>会话历史读取失败：{conversationError}</span>
      {!localConversationChangedRef.current && <button type="button" className="text-btn" disabled={sending || conversationLoading} onClick={() => setHistoryRetry(n => n + 1)}>重试</button>}
    </div>}

    <section className="ai-assistant-thread" ref={threadRef} onScroll={handleThreadScroll} aria-live="polite">
      {conversationLoading
        ? <div className="ai-assistant-loading"><Loader2 size={16} className="ai-spinner"/> 正在读取会话…</div>
        : messages.length === 0 && !compound && !assessment && !scheduleResult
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
              {message.team && <details className="agent-team"><summary>{message.team[message.team.length-1]?.role==='本地回退'?'AI 复核未完成，已保留本地方案':message.team[message.team.length-1]?.result==='正在分析…'?message.team[message.team.length-1].role+'中…':message.team.some(r=>r.role==='模型用量')?'AI 复核结束':'本地排程'} · 查看过程</summary>
                {message.team.filter(r=>r.role!=='未安排'&&r.role!=='容量提示').map(row=><div key={row.role}><b>{row.role}</b> {row.result}</div>)}</details>}
              {message.team?.filter(r=>r.role==='未安排'||r.role==='容量提示').map(r=>
                <details className="week-warning" key={r.role}><summary>{r.role==='未安排'?'查看补位、空档和未安排原因':r.result}</summary>{r.role==='未安排'?r.result.split('\n').map((note,i)=><div key={i}>{note}</div>):'可调整期限或规划范围后再试。'}</details>)}
              {message.agent && <AgentProgress answered={index < messages.length - 1} data={message.agent} running={message.status === 'streaming'}/>}
              <div className="ai-assistant-bubble">
                {message.role === 'user'
                  ? <p className="ai-assistant-user-text">{message.content}</p>
                  : message.weekDraft&&message.status==='streaming'
                    ? <span>本地排程已生成，正在保存候选…</span>
                  : message.weekDraft&&message.status==='error'
                    ? <span>候选保存未确认，已保留只读预览。{message.errorCode==='timeout'?'等待服务器响应超时。':message.errorMessage}</span>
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
              {!assessment && !suggestedScope && canSchedule && !sending && !nextStep && !flow.reader && !!message.agent?.taskRefs.length && message.status === 'complete' && index === messages.length - 1 &&
                <div className="agent-choices"><button type="button" onClick={() => void sendQuestion('安排这些任务')}>安排查询到的任务</button></div>}
              {!assessment && suggestedScope && canSchedule && !sending && !nextStep && !flow.reader && message.status==='complete' && index===messages.length-1 && (message.analysis || message.agent?.taskRefs.length) &&
                <div className="agent-choices" aria-label="按查询时段继续">
                  {!!message.agent?.taskRefs.length&&<button type="button" onClick={()=>openPlanning(planFromQuery(suggestedScope,projects,message.agent?.taskRefs))}>安排查询到的任务（{suggestedScope.label}）</button>}
                  {canSuggest&&<button type="button" onClick={()=>openPlanning(planFromQuery(suggestedScope,projects))}>重新安排{suggestedScope.label}</button>}
                </div>}
              {!assessment && !suggestedScope && canSuggest && !sending && !nextStep && !flow.reader && message.analysis && message.status === 'complete' && index === messages.length - 1 &&
                <div className="agent-choices" aria-label="根据分析继续">
                  {/风险|危险|建议先检查/.test(message.content) && <button type="button" onClick={() => void sendQuestion('调整最危险的项目')}>调整高风险项目</button>}
                  {/逾期/.test(message.content) && <button type="button" onClick={() => void sendQuestion('处理逾期任务')}>处理逾期</button>}
                  <button type="button" onClick={() => void sendQuestion('批量调整任务')}>批量调整任务</button>

                  <button type="button" onClick={() => void sendQuestion('帮我减负')}>找可延期任务</button>
                  <button type="button" onClick={() => void sendQuestion('继续完善这个项目')}>补充项目任务</button>
                  <button type="button" onClick={() => void sendQuestion('规划阶段任务')}>规划阶段任务</button>
                  <button type="button" onClick={() => void sendQuestion('规划阶段任务并排程')}>规划并排程</button>
                </div>}
              {flow.reader && index === messages.length - 1 && message.agent?.waiting &&
                <div className="agent-choices">
                  {message.agent.choices.map(choice => <button key={choice} type="button" onClick={() => void sendQuestion(choice)}>{choice}</button>)}
                  <button type="button" onClick={() => void sendQuestion('结束追问')}>结束追问</button>
                </div>}
              {message.role === 'assistant' && (message.operation || (message.weekDraft && ['streaming','error'].includes(message.status))) && <AssistantOperation preferences={preferences} drafts={batchDrafts.current} sending={sending}
                onReview={canSuggest && !flow.reader && !draft ? step => void sendQuestion('', undefined, step) : undefined}
                message={message.weekDraft?{...message,operation:{proposalId:'local-'+message.id,operation:message.weekDraft,state:'pending'}}:message}
                projects={projects}
                today={today}
                activeProjectId={activeProjectId}
                writeEnabled={writeEnabled && serverWriteEnabled}
                onApplyWrite={onApplyWrite}
                onApplyAction={onApplyAction}
                onPersistState={persistOperationState}
                onNotify={onNotify}
              />}
              {message.role === 'assistant' && <div className="ai-assistant-meta">
                {message.status !== 'streaming' && message.team?.some(r=>r.role==='模型用量') && <span className="ai-turn-cost">{message.team.find(r=>r.role==='模型用量')?.result} · 费用见用量明细</span>}
                {message.status !== 'streaming' && !message.team?.some(r=>r.role==='模型用量') && <span className="ai-turn-cost">
                  {message.usage?.local && ((message.operation?.operation as {changes?:{week?:boolean}})?.changes?.week?'保存候选 · ':'本地计算 · ')}
                  {message.usage?.totalTokens == null ? 'Token 未知' : `${message.usage.totalTokens} tokens`}
                  {' · '}{message.usage?.costCny == null ? '费用未知' : message.usage.costCny === 0 ? '¥0' :
                    message.usage.costCny < 0.00001 ? '< ¥0.00001' : '约 ¥' + message.usage.costCny.toFixed(5)}
                </span>}
                {!message.usage?.local && message.usage?.usageRecorded === false && <span className="warning">用量记录暂不可用</span>}
                {message.persisted === false && <span className="warning">本回答未保存到会话</span>}
                {message.status === 'cancelled' && <span>已停止</span>}
                {message.status === 'error' && !message.errorMessage && <span className="warning">{message.errorCode || '生成失败'}</span>}
                {message.status === 'interrupted' && <span className="warning">上次生成未完成</span>}
              </div>}
              {message.role==='user'&&message.content&&<div className="ai-assistant-message-actions">
                <CopyMessage content={message.content}/>
              </div>}
              {message.role === 'assistant' && (message.content || message.status === 'error') && message.status !== 'streaming' && <div className="ai-assistant-message-actions">
                {message.content && <CopyMessage answer content={message.content}/>}
                {message.diagnostic&&<details><summary>查看诊断</summary><small>{message.diagnostic}</small><button type="button" className="text-btn" onClick={()=>navigator.clipboard.writeText(message.diagnostic!).then(()=>onNotify('诊断已复制'),()=>onNotify('请手动复制诊断'))}>复制诊断</button></details>}
                {message.status === 'error' && <button type="button" className="text-btn" onClick={() => { void sendQuestion(message.retryText ?? previousUserContent(index), undefined, message.retryStep) }}><RotateCcw size={13}/> 重试</button>}
              </div>}
            </div>)}
      {scheduleResult?.owner===userId&&<div className="schedule-card schedule-result" role="status">
        <b>已更新 {scheduleResult.date} 的每日计划</b>
        {scheduleResult.rows.map((row,i)=><div key={i}>{row}</div>)}
        {!!scheduleResult.removed&&<div>移出 {scheduleResult.removed} 项，任务仍保留。</div>}
      </div>}
      {(compound||planning&&assessment&&!flow.reader&&!draft&&!nextStep)&&<div className="schedule-request">
        <span>{compound?.source??planning?.original.source}</span>
        <CopyMessage key={compound?.source??planning?.original.source} content={compound?.source??planning?.original.source??''}/>
        {planning&&(!compound||compound===planning.plan)&&!!planning.history.length&&<>
          <small>最近补充 · {planning.history[planning.history.length-1]}</small>
          <CopyMessage key={planning.revision} content={planning.history[planning.history.length-1]}/>
        </>}
      </div>}
    {compound && <IntentReview key={reviewKey.current} draftRef={reviewDraft} resolver={intentResolver} reviewOnOpen={reviewOnOpen.current} userId={userId} canWrite={canSuggest} apply={candidate=>{
        if(!isAiCacheEpochCurrent(cacheEpoch)) return {ok:false,error:'账号已变化'}
        const result=onApplyDay(candidate)
        if(result.ok){
          savePlanning()
          resetFlow()
          queryCache.clear()
          const {date,changes,removed}=candidate.summary
          setScheduleResult({owner:userId,date,rows:changes.map(b=>b.start.slice(11,16)+'–'+b.end.slice(11,16)+' · '+b.title),removed:removed.length})
          onNotify('已应用全部排程变更，等待云端同步')
        }
        return result
      }} preferences={preferences} projects={projects} initial={compound} session={planning?.plan===compound?planning:undefined}
      resume={(plan,usage)=>{
        if(planning && compound===planning.plan){
          savePlanning(selectPlanningMatches(planning,plan,projects))
        }else{
          resetFlow()
          savePlanning({...startPlanning(plan,projects,generation.current),usage})
        }
      }} today={today} configId={configId} model={model} getAccessToken={getAccessToken}
      send={()=>{setCompound(undefined);void sendQuestion(compound.source,undefined,undefined,undefined,true)}} close={()=>setCompound(undefined)} edit={()=>{setInput(compound.source);setCompound(undefined)}}/>}
      {!compound && planning && assessment && !flow.reader && !draft && !nextStep && <div className="planning-session schedule-card">
        {planning.plan.conversational&&<div className="draft-summary" aria-live="polite">
          {needsDate?planning.plan.items.map((item,i)=><div key={i}><b>{i+1}. {item.title}</b><span>{item.minutes?item.minutes+' 分钟':'时长待确认'}</span></div>):<div><b>{planning.plan.operation?({move:'移动排程',overwrite:'覆盖时段',replan:'重新排程',supplement:'补充安排'})[planning.plan.operation]:'待确认'} · {planning.plan.scope.date}</b>{planning.plan.anchor?<span>{planning.plan.anchor.title} {planning.plan.anchor.end.slice(11,16)} 结束 · 休息 {planning.plan.anchor.rest} 分钟</span>:<span>{planning.plan.scope.start??({morning:'上午',afternoon:'下午',evening:'晚上',day:'全天'}[planning.plan.scope.period??'day'])} · {planning.plan.items.length} 项</span>}</div>}
          {!dataChanges.length&&assessment.preview.ok&&assessment.preview.released.length>0&&<div><b>{planning.plan.operation==='move'?'原时段':'将释放的时段'}</b><span>{assessment.preview.released.map(b=>b.title+' '+b.start.slice(11,16)+'–'+b.end.slice(11,16)).join('、')}</span></div>}
          {!dataChanges.length&&!pendingMatch&&assessment.day?.rows.map((row,i)=>{
            const selected=assessment.matches.find(m=>m.selected&&JSON.stringify(m.selected.ref)===JSON.stringify(row.item.ref))?.selected
            return <div key={i}><b>{selected?.title??row.item.title}{selected&&' · '+selected.label.split(' · ')[0]}{row.item.preferTemporary&&' · 新临时任务'}</b>
              <span>{clockLabel(row.start)}–{clockLabel(row.end)} · {row.end-row.start} 分钟</span></div>
          })}
        </div>}
        <div className="planning-guidance" role="status">{dataChanges.length?'检测到 '+dataChanges.length+' 项变化，请刷新数据后核对。':planning.clarification??(needsDate?'希望安排在哪一天？也可以输入具体日期，例如 '+today:assessment.advice.prompt)}</div>
        {needsDate&&<div className="agent-choices">
          {['今天自动安排','今天下午','今晚','明天'].map(label=><button type="button" key={label} onClick={()=>void sendQuestion(label)}>{label}</button>)}
        </div>}
        {!dataChanges.length&&assessment.slotOptions.length>0&&<div className="planning-options">
          {assessment.slotOptions.map(({label},i)=><button type="button" className="secondary-btn small" key={i} disabled={sending||conversationLoading} onClick={()=>void sendQuestion(label)}>{label}</button>)}
        </div>}
        {!dataChanges.length&&!assessment.preview.ok&&'moveOptions' in assessment.preview&&<div className="planning-options">
          {assessment.preview.moveOptions?.map(b=><button type="button" className="secondary-btn small" key={b.start} onClick={()=>void sendQuestion(b.start.slice(11,16))}>{b.start.slice(11,16)}–{b.end.slice(11,16)}</button>)}
        </div>}
        {pendingMatch&&!dataChanges.length&&<div className="planning-options">
          {pendingMatch.choices.map((choice,i)=><button type="button" className="secondary-btn small" disabled={!!choice.blocked||sending||conversationLoading} key={JSON.stringify(choice.ref)} onClick={()=>void sendQuestion('第'+(i+1)+'项')}>{i+1}. {choice.label} · {choice.title}{choice.blocked?' · '+choice.blocked:''}</button>)}
          {(pendingMatch.kind==='temporary'||pendingMatch.canProposeNew)&&<button type="button" className="secondary-btn small" onClick={()=>void sendQuestion('新建临时任务')}>新建临时任务</button>}
        </div>}
        {assessment.advice.step==='duration'&&!input.trim()&&[15,30,45,60].map(n=><button type="button" className="secondary-btn small" key={n} disabled={sending||conversationLoading} onClick={()=>void sendQuestion(n+'分钟')}>{n} 分钟</button>)}
        {assessment.advice.step==='adjust'&&assessment.day?.shortfall&&assessment.day.choices.length===1&&!input.trim()?<button type="button" className="secondary-btn small" onClick={()=>void sendQuestion('复用固定休息')}>{assessment.day.choices[0].label}</button>:null}
        {!needsDate&&<><button type="button" className="text-btn" disabled={sending||conversationLoading} onClick={()=>openPlanning(planning.plan)}>继续规划 · {planning.plan.scope.date}</button>
        {!dataChanges.length&&!pendingMatch&&!assessment.slotOptions.length&&<button type="button" className="secondary-btn small" disabled={sending||conversationLoading} onClick={()=>openPlanning(planning.plan,assessment.advice.step==='ready')}>{assessment.advice.step==='ready'&&!canSuggest?'查看时间表':planning.plan.conversational&&assessment.advice.step==='ready'?'核对并写入':assessment.advice.action}</button>}
        <button type="button" className="text-btn" disabled={sending||conversationLoading} onClick={()=>{
          const next=revisePlanning(planning,'刷新数据',projects,today)
          if(next){savePlanning(next);openPlanning(next.plan)}
        }}>刷新数据</button></>}
        <button type="button" className="text-btn" onClick={()=>savePlanning()}>结束规划</button>
      </div>}
      <div ref={endRef}/>
    </section>

    {!nearBottom && messages.length > 0 && <button type="button" className="ai-assistant-jump" onClick={scrollToBottom}><ArrowDown size={15}/> 回到最新</button>}

    <div className="ai-assistant-composer-wrap">
      {sendError && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{sendError}</span></div>}
      {nextMenu && 'choices' in nextMenu && <div className="agent-clarify" aria-live="polite">
        <b>{nextMenu.title}</b>
        <small>选择后生成预览，确认前不会修改数据。</small>
        <div className="agent-choices">{nextMenu.choices.map(({ label, step }, i) =>
          <button key={i} type="button" onClick={() => void sendQuestion('', undefined, step)}>{label}</button>)}
          <button type="button" onClick={() => { resetFlow(); setSendError('') }}>取消</button>
        </div>
      </div>}
      {references.length > 0 && <div className="agent-clarify">
        <b>你指的是哪一个？</b>
        <div className="agent-choices">{references.map((choice, index) =>
          <button type="button" key={index} onClick={() => void sendQuestion(choice.question, choice.proposalId)}>{choice.label}</button>)}
          <button type="button" onClick={resetFlow}>取消</button></div>
      </div>}
      {deferral && <div className="agent-clarify">
        <b>请核对要延期 {deferral.days} 天的任务</b>
        <small>选择后填入输入框，发送后生成预览。</small>
        <div className="agent-choices">{projectTaskRefs(readProjects({ projects }, false)).filter(r => deferral.ids.includes(r.task.id)).map(({ project, stage, task }) =>
          <button key={task.id} type="button" onClick={() => chooseDeferral(task.id)}>{project.title} / {stage.title} · {task.title}（{task.dueDate || '无截止日期'}）</button>)}
          <button type="button" onClick={() => setDeferral(null)}>取消</button></div>
      </div>}
      {draft && prompt && <div className="agent-clarify" aria-live="polite">
        <b>{prompt.title}</b>
        <small>{goalSummary(draft) || '可一次输入目标、每日投入、休息日和周期。'} · 可直接补充或修改条件，打卡在预览中选择。</small>
        <div className="agent-choices">{prompt.choices.map(choice =>
          <button type="button" key={choice} onClick={() => void sendQuestion(choice)}>{choice}</button>)}
          <button type="button" onClick={resetFlow}>取消</button></div>
      </div>}
        <div className="agent-controls">
          <div role="group" aria-label="回答方式">
            {(['auto','agent','chat'] as const).map((id, i) => <button type="button" key={id} disabled={sending}
              aria-pressed={mode === id} onClick={() => { if (mode !== id) { setCompound(undefined); resetFlow(); setMode(id) } }}>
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
            placeholder={sending ? '正在生成…' : planning && mode==='auto' && !draft && !nextStep ? '补充本次规划，例如投简历给45分钟' : draft ? '补充或修改要求，例如每天两小时，持续八周' : flow.reader ? '补充信息，继续分析…' : mode === 'agent' ? '输入分析目标或指定排程时段…' : '问项目进度、分析工时，或描述要改的内容'}
            disabled={sending}
            aria-label="AI 助手输入框"
          />
          {sending
            ? <button type="button" className="secondary-btn" onClick={stopGeneration} aria-label="停止生成"><Square size={14}/></button>
            : <button type="submit" className="primary-btn" disabled={conversationLoading || clearLoading || !input.trim() || ((!configId || serverChatEnabled === false) && !memoryCommand(input, preferences))} aria-label="发送"><Send size={15}/></button>}
        </div>
        <div className="ai-assistant-composer-actions">
          <small>{input.length}/{MAX_QUESTION_CHARS} · Enter 发送</small>
        </div>
      </form>
      <p className="ai-assistant-hint">对话保存在当前账号。分析按轮计费，修改任务前会请你确认。</p>
    </div>

    {memory && <MemoryPreview command={memory} current={preferences} onClose={() => setMemory(undefined)} onSave={commitPreferences}/>}
    {options && <Modal title="分析设置" onClose={() => setOptions(false)}>
      <div className="agent-settings">
        <p>自动模式会根据问题调用只读工具。深度分析最多 8 轮，按轮计费。普通对话保留任务操作预览。</p>
        <label>工具调用<Select aria-label="工具调用" value={native ? 'native' : 'json'} onChange={e => setNative(e.target.value === 'native')}>
          <option value="native">原生优先</option><option value="json">JSON 兼容</option></Select></label>
        <label>费用提醒（元）<input type="number" min="0.01" step="0.01" placeholder="不限" value={budget} onChange={e => setBudget(e.target.value)}/></label>
        <small>设置对新分析生效。每轮结束后检查，达到额度或价格未知时停止后续调用，单轮可能超额。</small>
        {userId && <PreferenceEditor userId={userId} projects={projects} current={preferences} onSave={commitPreferences}/>}
        <button className="primary-btn" onClick={() => setOptions(false)}>完成</button>
      </div></Modal>}
    {confirmClearOpen && <Modal title="新建会话" onClose={() => { if (!clearLoading) setConfirmClearOpen(false) }}>
      <div className="ai-assistant-confirm">
        <p>{planning&&'当前规划将同时结束。'}将清除当前会话的 <b>{messages.length}</b> 条消息，并开始一个新会话。</p>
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
