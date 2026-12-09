import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Loader2, Lock, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import type { Project } from '../../types'
import { EmptyState, Select } from '../common'
import { getAiConfigStatus, listAiConfigs, listAiModels, type AiConfigView, type AiModelOption } from '../../lib/ai/configApi'
import { proposeAiOperation, sendAiChat, type AiChatUsage } from '../../lib/ai/chatApi'
import { buildChatContext } from '../../lib/ai/chatContext'
import {
  buildWriteCandidate,
  type AiWriteCandidate,
  type AiWriteCandidateStatus,
  type AiWritePermission,
} from '../../lib/ai/writeOperations'
import { isAiWriteFailure } from '../../lib/ai/writeProtocol'
import { AiOperationPreview } from './aiOperationPreview'
import {
  buildChatHistory,
  labErrorMessage,
  modelOptions,
  summariseContext,
  LAB_MAX_QUESTION_CHARS,
  type LabChatMessage,
  type LabContextSummary,
} from '../../lib/ai/labSession'

interface AiLabPageProps {
  projects: Project[]
  today: string
  userId: string | null
  cloudSession: boolean
  writeEnabled: boolean
  onLogin: () => void
  onNotify: (message: string) => void
  getAccessToken: () => Promise<string | null>
  onApplyWrite: (candidate: AiWriteCandidate) => { ok: boolean; error?: string; cloud?: 'local' | 'pending' }
}

interface LabMessage extends LabChatMessage {
  id: string
  meta?: {
    model: string
    requestId: string
    usage: AiChatUsage
    context: LabContextSummary
    usageRecorded: boolean
  }
}

let messageSeed = 0
function nextMessageId(): string {
  messageSeed += 1
  return `lab-${Date.now()}-${messageSeed}`
}

function configLabel(config: AiConfigView): string {
  let host = config.baseUrl
  try { host = new URL(config.baseUrl).host } catch { /* keep raw */ }
  return `${config.name} · ${host}`
}

export function AiLabPage({
  projects,
  today,
  userId,
  cloudSession,
  writeEnabled,
  onLogin,
  onNotify,
  getAccessToken,
  onApplyWrite,
}: AiLabPageProps) {
  const [configs, setConfigs] = useState<AiConfigView[]>([])
  const [configsLoading, setConfigsLoading] = useState(false)
  const [configsError, setConfigsError] = useState('')
  const [serverChatEnabled, setServerChatEnabled] = useState<boolean | null>(null)
  const [configId, setConfigId] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<AiModelOption[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [messages, setMessages] = useState<LabMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [lastRun, setLastRun] = useState<LabContextSummary | null>(null)
  const [mode, setMode] = useState<'read' | 'write'>('read')
  const [writeCandidate, setWriteCandidate] = useState<AiWriteCandidate | null>(null)
  const [writeStatus, setWriteStatus] = useState<AiWriteCandidateStatus | null>(null)
  const [writeCloud, setWriteCloud] = useState<'local' | 'pending' | undefined>(undefined)
  const [writeUsageRecorded, setWriteUsageRecorded] = useState<boolean | null>(null)
  const [writeQuestion, setWriteQuestion] = useState('')
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!writeEnabled && mode === 'write') setMode('read')
  }, [writeEnabled, mode])

  useEffect(() => {
    if (!cloudSession || !userId) {
      setConfigs([])
      setConfigsError('')
      setServerChatEnabled(null)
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
        // Model listing is optional; the configured default model stays available.
      } finally {
        if (!cancelled) setModelsLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [configId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages.length, sending])

  const availableModels = modelOptions(model, models)

  async function sendQuestion() {
    const question = input.trim()
    if (!question || sending) return
    if (question.length > LAB_MAX_QUESTION_CHARS) {
      setSendError(`问题不能超过 ${LAB_MAX_QUESTION_CHARS} 字符。`)
      return
    }
    if (!cloudSession || !userId) {
      onLogin()
      return
    }
    if (!configId) {
      setSendError('请先选择 AI 服务。')
      return
    }
    if (serverChatEnabled === false) {
      setSendError('服务端未启用 AI 聊天，Preview 需设置 AI_CHAT_ENABLED=true。')
      return
    }

    const history = buildChatHistory(messages, question)
    setInput('')
    setSendError('')
    setSending(true)
    try {
      const token = await getAccessToken()
      if (!token) throw new Error('登录状态已失效，请重新登录后再试。')
      const built = buildChatContext(projects, question, { today })
      const summary = summariseContext(built)
      setLastRun(summary)
      if (mode === 'write') {
        setWriteQuestion(question)
        setWriteCandidate(null)
        setWriteStatus(null)
        setWriteCloud(undefined)
        setWriteUsageRecorded(null)
        const proposal = await proposeAiOperation(token, [{ role: 'user', content: question }], built.context, {
          providerConfigId: configId,
          ...(model ? { model } : {}),
        })
        setWriteUsageRecorded(proposal.usageRecorded)
        if (proposal.operation === null) {
          setSendError('AI 未生成可执行操作。请换一种说法，或先查看只读数据。')
          return
        }
        const permissions = new Set<AiWritePermission>(['plan:write'])
        const candidate = buildWriteCandidate(projects, proposal.operation, {
          permissions,
          now: new Date().toISOString(),
          today,
        })
        if (isAiWriteFailure(candidate)) {
          setSendError(candidate.error)
          return
        }
        setWriteCandidate(candidate.value)
        setWriteStatus('preview')
        onNotify(proposal.usageRecorded ? '已生成候选操作，尚未应用' : '已生成候选操作，但用量记录暂不可用')
        return
      }
      const userMessage: LabMessage = { id: nextMessageId(), role: 'user', content: question }
      setMessages(prev => [...prev, userMessage])
      const response = await sendAiChat(token, history, built.context, {
        providerConfigId: configId,
        ...(model ? { model } : {}),
      })
      setMessages(prev => [...prev, {
        id: nextMessageId(),
        role: 'assistant',
        content: response.reply,
        meta: {
          model: response.model,
          requestId: response.requestId,
          usage: response.usage,
          context: summary,
          usageRecorded: response.usageRecorded,
        },
      }])
      onNotify(response.usageRecorded ? 'AI 回复完成' : 'AI 回复完成，但用量记录暂不可用')
    } catch (error) {
      const message = labErrorMessage(error)
      setSendError(message)
      if (mode === 'read') {
        setMessages(prev => [...prev, {
          id: nextMessageId(),
          role: 'assistant',
          content: message,
          error: true,
        }])
      }
    } finally {
      setSending(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void sendQuestion()
  }

  function clearConversation() {
    setMessages([])
    setLastRun(null)
    setSendError('')
    setInput('')
    setWriteCandidate(null)
    setWriteStatus(null)
    setWriteCloud(undefined)
    setWriteUsageRecorded(null)
    setWriteQuestion('')
  }

  function confirmWrite() {
    if (!writeCandidate || writeStatus === 'applying' || writeStatus === 'applied') return
    setWriteStatus('applying')
    setSendError('')
    const result = onApplyWrite(writeCandidate)
    if (result.ok) {
      setWriteStatus('applied')
      setWriteCloud(result.cloud ?? 'local')
      onNotify(result.cloud === 'pending'
        ? '已应用到本地，云端同步状态见顶部同步指示'
        : '已应用到本地')
    } else {
      setWriteStatus('failed')
      setSendError(result.error || '写操作应用失败')
    }
  }

  function cancelWrite() {
    setWriteStatus('cancelled')
    setSendError('')
  }

  function resetWrite() {
    setWriteCandidate(null)
    setWriteStatus(null)
    setWriteCloud(undefined)
    setWriteUsageRecorded(null)
    setWriteQuestion('')
    setSendError('')
  }

  return <div className="ai-page ai-lab-page" data-ai-lab>
    <div className="page-heading ai-page-heading">
      <div>
        <div className="eyebrow">{mode === 'write' ? 'AI WRITE CANDIDATE LAB' : 'AI READ-ONLY LAB'}</div>
        <h1>{mode === 'write' ? 'AI 写操作候选' : 'AI 测试工作台'}</h1>
        <p>{mode === 'write'
          ? 'AI 只生成候选操作；确认后会重新校验，再通过现有 updateProjects 应用到本地。'
          : '真实登录、当前项目数据与只读查询；不会创建、修改或删除任何业务数据。'}</p>
      </div>
      <div className="page-actions">
        {writeEnabled && <div className="segmented ai-lab-mode" role="tablist" aria-label="工作台模式">
          <button type="button" role="tab" aria-selected={mode === 'read'} className={mode === 'read' ? 'active' : ''} onClick={() => { setMode('read'); setSendError('') }}>只读</button>
          <button type="button" role="tab" aria-selected={mode === 'write'} className={mode === 'write' ? 'active' : ''} onClick={() => { setMode('write'); setSendError('') }}>写候选</button>
        </div>}
        <span className="ai-lab-badge"><ShieldCheck size={13}/> {mode === 'write' ? '不自动执行' : '只读'}</span>
        <button type="button" className="secondary-btn small" onClick={clearConversation} disabled={messages.length === 0 && !lastRun && !writeCandidate}>
          <Trash2 size={14}/> 清空对话
        </button>
      </div>
    </div>

    {!cloudSession || !userId
      ? <section className="panel ai-settings-login">
          <div className="ai-login-icon"><Lock size={18}/></div>
          <div><b>需要登录云端账号</b><small>该工作台使用真实 Supabase 登录和已配置的 AI 服务，不展示 API Key。</small></div>
          <button type="button" className="primary-btn small" onClick={onLogin}>登录账号</button>
        </section>
      : <>
          <section className="panel ai-lab-config">
            <div className="ai-lab-config-row">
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
              <div className="ai-lab-config-status">
                {configsLoading || modelsLoading ? <span className="ai-lab-status unknown"><Loader2 size={13} className="ai-spinner"/> 读取配置…</span>
                  : serverChatEnabled === true ? <span className="ai-lab-status ok">服务端已启用</span>
                    : serverChatEnabled === false ? <span className="ai-lab-status off">服务端未启用</span>
                      : <span className="ai-lab-status unknown">服务端状态未知</span>}
              </div>
            </div>
            {configsError && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{configsError}</span></div>}
            {serverChatEnabled === false && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>服务端未启用 AI 聊天；Preview 需设置 AI_CHAT_ENABLED=true，生产必须保持关闭。</span></div>}
          </section>

          <section className="panel ai-lab-context">
            <div className="panel-heading">
              <div><h3>本次上下文</h3><p>只展示实际注入的只读命令，不展示原始项目文档。</p></div>
              {lastRun && <span className="small-count">{lastRun.bytes.toLocaleString('en-US')} 字节</span>}
            </div>
            {!lastRun
              ? <p className="muted-paragraph">发送问题后显示本次命中的只读查询、是否裁剪以及上下文是否为空。</p>
              : <div className="ai-lab-context-body">
                  {lastRun.empty
                    ? <span className="ai-lab-chip empty">上下文为空 · 未匹配到只读查询</span>
                    : lastRun.commands.map(command => <span key={command} className="ai-lab-chip">{command}</span>)}
                  {lastRun.truncated && <span className="ai-lab-chip warning">已裁剪</span>}
                  <span className="ai-lab-chip neutral">{lastRun.label}</span>
                </div>}
          </section>

          {mode === 'write' && writeUsageRecorded === false && (
            <p className="ai-lab-usage-warning" role="status">候选已生成，但用量记录暂不可用。</p>
          )}

          {mode === 'write' && (writeCandidate
            ? <AiOperationPreview
                candidate={writeCandidate}
                status={writeStatus ?? 'preview'}
                error={sendError}
                cloud={writeCloud}
                onConfirm={confirmWrite}
                onCancel={cancelWrite}
                onReset={resetWrite}
              />
            : <section className="panel ai-lab-write-intro">
                <div className="panel-heading">
                  <div><h3>写操作候选</h3><p>AI 只生成候选；不会自动执行，也不会绕过现有同步链路。</p></div>
                </div>
                {writeQuestion && <p className="muted-paragraph">最近请求：{writeQuestion}</p>}
                <p className="muted-paragraph">支持创建任务、修改标题/日期/优先级/状态、删除任务；一次只允许一个操作。</p>
              </section>)}

          <section className="panel ai-lab-chat">
            {mode === 'read'
              ? <div className="ai-lab-messages" aria-live="polite">
                  {messages.length === 0
                    ? <EmptyState icon={<Sparkles/>} title="开始一次只读测试" desc="例如：查询今天的计划、本周未完成任务、项目进度或统计数据。" />
                    : messages.map(message => <div key={message.id} className={`ai-lab-message ${message.role} ${message.error ? 'error' : ''}`}>
                        <div className="ai-lab-bubble">{message.content}</div>
                        {message.meta && <div className="ai-lab-meta">
                          <span>{message.meta.model}</span>
                          <span>{message.meta.context.empty ? '未注入上下文' : message.meta.context.commands.join('、')}</span>
                          {message.meta.context.truncated && <span className="warning">上下文已裁剪</span>}
                          <span>{message.meta.usage.totalTokens === null ? 'Token 未知' : `${message.meta.usage.totalTokens} tokens`}</span>
                          {message.meta.usageRecorded === false && <span className="warning">回答已生成，但用量记录暂不可用</span>}
                          <span title={message.meta.requestId}>request {message.meta.requestId.slice(0, 18)}</span>
                        </div>}
                      </div>)}
                  {sending && <div className="ai-lab-message assistant"><div className="ai-lab-bubble pending"><Loader2 size={14} className="ai-spinner"/> 正在请求 AI 并记录用量…</div></div>}
                  <div ref={messagesEndRef}/>
                </div>
              : <p className="muted-paragraph ai-lab-write-note">
                  输入一个写操作请求。AI 返回候选后，请检查变更预览并主动确认；关闭或取消不会写入任何数据。
                </p>}
            {sendError && (mode === 'read' || !writeCandidate) && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{sendError}</span></div>}
            <form className="ai-lab-composer" onSubmit={submit}>
              <textarea
                value={input}
                onChange={event => setInput(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    void sendQuestion()
                  }
                }}
                maxLength={LAB_MAX_QUESTION_CHARS}
                rows={3}
                placeholder={mode === 'write'
                  ? '描述要创建、修改或删除的任务，例如：把任务-t1 的截止日期改到 2026-12-20…'
                  : '输入问题，例如：查询本周未完成任务、我的项目进度或统计完成率…'}
                disabled={sending}
                aria-label={mode === 'write' ? 'AI 写操作请求' : 'AI 测试问题'}
              />
              <div className="ai-lab-composer-actions">
                <small>{input.length}/{LAB_MAX_QUESTION_CHARS} · Enter 发送，Shift+Enter 换行</small>
                <button type="submit" className="primary-btn" disabled={sending || !input.trim() || !configId || serverChatEnabled === false}>
                  {sending ? <Loader2 size={15} className="ai-spinner"/> : <Send size={15}/>} {mode === 'write' ? '生成候选' : '发送'}
                </button>
              </div>
            </form>
            <p className="ai-lab-hint">{mode === 'write'
              ? '写候选默认不启用；服务端还需要 AI_WRITE_ENABLED=true 和 Preview 分支。确认后只声明“已应用到本地”，云端同步状态以顶部指示为准。'
              : '只读测试：AI 不能执行写操作；上下文最多 3 个只读查询，服务端会再次校验并记录用量。'}</p>
          </section>
        </>}
  </div>
}
