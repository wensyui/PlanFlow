import { useEffect, useRef, useState } from 'react'
import type { Project } from '../../../types'
import { createCommandContext } from '../../../lib/ai/commands'
import { ReadAgent, type AgentReply } from '../../../lib/ai/agent/runtime'
import { aiRequestJson } from '../../../lib/ai/apiClient'
import { getAiCacheEpoch, isAiCacheEpochCurrent } from '../../../lib/ai/aiPageCache'

interface Props {
  projects: Project[]
  today: string
  userId: string
  configId: string
  model: string
  token: () => Promise<string | null>
  close: () => void
}

export function AgentPanel({ projects, today, userId, configId, model, token, close }: Props) {
  const [input, setInput] = useState('')
  const [log, setLog] = useState<string[]>([])
  const [status, setStatus] = useState('')
  const [native, setNative] = useState(true)
  const [budget, setBudget] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const pending = useRef<ReadAgent | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pending.current) setStatus('数据已变化，请重新发起分析。')
    pending.current = null
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [projects, today])
  useEffect(() => {
    if (busy && !active.current) {
      setBusy(false)
      setStatus('数据已变化，请重新发起分析。')
    }
  }, [projects, today, busy])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [log, status])

  function stop(message: string) {
    active.current?.abort()
    active.current = null
    pending.current = null
    setStatus(message)
    setBusy(false)
  }

  async function submit() {
    const question = input.trim()
    if (!question || active.current || !configId) return
    const run = pending.current ?? new ReadAgent(createCommandContext(projects, { today, permissions: ['plan:read'] }), native, budget ? Number(budget) : undefined)
    setLog(pending.current ? [...log, question] : [question])
    pending.current = null
    const epoch = getAiCacheEpoch(userId)
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => stop('分析超时，已停止。'), 120000)
    const guard = () => {
      controller.signal.throwIfAborted()
      if (!isAiCacheEpochCurrent(epoch)) throw new Error('登录状态已变化，请重新登录。')
    }
    setInput('')
    setBusy(true)
    setStatus('准备分析…')
    const summary = () => [
      (run.fallback ? '原生请求被拒，已切换 JSON' : native ? '原生优先' : 'JSON') +
      ' · ' + (run.missingCost ? '费用未知' : '约 ¥' + run.cost.toFixed(5)),
      run.remaining.length ? '待查询 ' + run.remaining.join(' → ') : '',
      '第 ' + run.rounds + ' 轮 · ' + run.trace.length + ' 次查询 · ' + run.tokens + ' tokens' + (run.missingUsage ? '（用量记录不完整）' : ''),
    ].filter(Boolean).join('\n')
    try {
      const key = await token()
      guard()
      if (!key) throw new Error('请重新登录。')
      const answer = await run.run(question, (messages, useNative) => aiRequestJson<AgentReply>('/chat', key, {}, {
        method: 'POST', signal: controller.signal,
        headers: { 'X-PlanFlow-Mode': 'agent-read', 'X-PlanFlow-Tools': useNative ? 'native' : 'json' },
        body: JSON.stringify({ providerConfigId: configId, model: model || undefined, messages,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, maxOutputTokens: 1800 }),
      }), guard, () => setStatus(summary() + '\n' + run.trace.join('\n')))
      guard()
      if (run.waiting) pending.current = run
      setLog(prev => [...prev, answer])
      setStatus(summary() + (run.waiting ? ' · 等待补充' : ' · 已完成') + '\n' + run.trace.join('\n'))
    } catch (e) {
      if (!controller.signal.aborted) setStatus(summary() + '\n' + (e instanceof Error ? e.message : '分析失败'))
    } finally {
      clearTimeout(timer)
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  return <>
    <section className="ai-assistant-thread agent-thread" aria-live="polite">
      <strong>Agent · 只读分析</strong>
      <small>每次分析最多 8 轮，会把查询结果发送给所选模型。仅在本页保留本次分析，按轮计费。</small>
      <fieldset className="agent-options" disabled={busy || !!pending.current}>
        <label>工具调用 <select value={native ? 'native' : 'json'} onChange={e => setNative(e.target.value === 'native')}>
          <option value="native">原生优先</option><option value="json">JSON 兼容</option>
        </select></label>
        <label>费用提醒（元） <input type="number" min="0.01" step="0.01" placeholder="不限" value={budget} onChange={e => setBudget(e.target.value)}/></label>
        <small>每轮结束后检查。达到额度或价格未知时停止后续调用，单轮可能超额。</small>
      </fieldset>
      {!log.length && <button className="text-btn" onClick={() => setInput('结合逾期任务和本周统计，建议我今天先推进哪个项目？')}>试试分析本周的项目风险</button>}
      {log.map((item, i) => <div key={i}><b>{i % 2 ? 'Agent' : '你'}</b><p>{item}</p></div>)}
      <small>{status}</small><div ref={end}/>
    </section>
    <div className="ai-assistant-composer-wrap">
      <form className="ai-assistant-composer" onSubmit={e => { e.preventDefault(); void submit() }}>
        <div className="ai-assistant-composer-row">
          <textarea aria-label="Agent 输入框" rows={2} maxLength={4000} value={input} disabled={busy}
            placeholder={pending.current ? '补充信息，继续分析' : '输入新的分析目标'} onChange={e => setInput(e.target.value)}/>
          {busy ? <button type="button" className="secondary-btn" onClick={() => stop('已停止')}>停止</button>
            : <button className="primary-btn" disabled={!configId || !input.trim()}>{pending.current ? '继续' : '分析'}</button>}
        </div>
      </form>
      <div><button className="text-btn" onClick={close}>返回对话</button>
        {pending.current && <button className="text-btn" onClick={() => stop('已结束追问')}>结束追问</button>}</div>
    </div>
  </>
}
