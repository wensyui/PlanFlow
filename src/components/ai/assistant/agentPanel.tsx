import { wantsRiskRanking } from '../../../lib/ai/agent/risk'
import { Activity, CheckCircle2, ChevronDown, Sparkles } from 'lucide-react'
import { classifyAiIntent, isApprovalMessage } from '../../../lib/ai/intent'
import { asksAvailability, type ReadAgent } from '../../../lib/ai/agent/runtime'

const names: Record<string, string> = {
  project_risk: '项目风险对比', query_projects: '项目进度', query_tasks: '任务清单', query_calendar: '日历', query_daily_plan: '每日计划',
  query_stats: '周期统计', query_reminders: '到期提醒', query_important_days: '重要日', query_checkin: '打卡记录', task_detail: '任务详情',
  project_load: '项目工作量', history_hours: '历史工时', review_history: '周复盘', available_time: '空闲时间',
}

export function needsAnalysis(text: string, followup: boolean) {
  if (classifyAiIntent(text) === 'operation' || isApprovalMessage(text)) return false
  return wantsRiskRanking(text) || asksAvailability(text) || /分析|对比|比较|延期风险|工作量|空闲时间|实际耗时|专注时间|复盘|优先做|优先处理|先推进|优先推进/.test(text)
    || (followup && /^(那|再|其中|这些|哪些|为什么|具体|继续|还|如果|它|他们|上面|刚才)/.test(text))
}

export function autoRoute(text: string, followup: boolean) {
  if (/^执行.*操作/.test(text) || isApprovalMessage(text) || classifyAiIntent(text) === 'operation') return 'stream'
  if (needsAnalysis(text, followup)) return 'analysis'
  if (/^(你好|您好|嗨|谢谢|早上好|晚上好|hi|hello)[！!。？?\s]*$/i.test(text)
    || /^(今天|明天|后天|今日)(有)?(什么|哪些)任务[？?。]?$/.test(text)) return 'stream'
  // Short standalone phrases can stream directly. Let the model interpret implicit goals and references.
  if (!followup && text.length <= 7 && !/[我忙空赶满险时间项目效率？?]/.test(text)) return 'stream'
  return 'semantic'
}

export function agentSnapshot(run: ReadAgent) {
  return { requestMs:run.requestMs,requestChars:run.requestChars,cacheHits:run.cacheHits,failureStage:run.failureStage,taskRefs: [...run.taskRefs.values()], choices: run.choices, rounds: run.rounds, tokens: run.tokens, cost: run.missingCost ? null : run.cost, fallback: run.fallback,
    trace: run.trace.map(line => line.replace(/^\w+/, key => names[key] ?? key)),
    remaining: run.remaining.map(key => names[key] ?? key), waiting: run.waiting, missing: run.missingUsage }
}
export type AgentSnapshot = ReturnType<typeof agentSnapshot>

export function ThinkingDots() {
  return <span className="ai-thinking" aria-hidden="true"><i/><i/><i/></span>
}

export function AgentProgress({ data, running, answered }: { data: AgentSnapshot; running: boolean; answered: boolean }) {
  return <details className="agent-progress">
    <summary>
      {running ? <ThinkingDots/> : data.waiting ? <Sparkles size={15}/> : <Activity size={15}/>}
      <b>{running ? data.remaining[0] ? '正在查询' + data.remaining[0] : '正在分析' : data.waiting ? answered ? '已补充' : '等待补充' : '分析记录'}</b>
      <span>{data.rounds} 轮 · {data.trace.length} 次查询</span><ChevronDown size={14}/>
    </summary>
    <div>{data.trace.map((row, i) => <div key={i}><CheckCircle2 size={13}/>{row}</div>)}
      {data.remaining.length > 0 && <div>待查 · {data.remaining.join('、')}</div>}
      <div>请求耗时 {data.requestMs} ms · 输入 {data.requestChars} 字符 · 查询复用 {data.cacheHits} 次{data.failureStage?' · 降级阶段 '+data.failureStage:''}</div>
      <small>本次分析累计 {data.tokens} tokens · {data.cost == null ? '费用未知' : '约 ¥' + data.cost.toFixed(5)}
        {data.fallback && ' · 已切换 JSON'}{data.missing && ' · 用量记录不完整'}</small>
    </div>
  </details>
}
