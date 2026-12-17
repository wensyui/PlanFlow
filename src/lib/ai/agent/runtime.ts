import type { AiCommandContext } from '../commands'
import { agentTools as tools, runTool } from './tools'

const catalog = tools.map(t => t.name + ' ' + t.description + ' ' + t.parameters.map(p =>
  p.name + (p.required ? ':' : '?:') + (p.values?.join('|') || p.type) + '(' + p.description + ')'
).join(',')).join('\n')

type Call = { name: string; args: Record<string, unknown> }
type Decision = { type: 'plan'; steps: string[] } | { type: 'tools'; calls: Call[] } | { type: 'ask' | 'finish'; text: string }
export type AgentReply = { reply: string; persisted?: boolean; costCny?: number | null; usage: { totalTokens: number | null }; usageRecorded: boolean }
export type AgentStep = (messages: { role: 'user'; content: string }[], native: boolean) => Promise<AgentReply>

export function parseAgentDecision(text: string): Decision | null {
  try {
    const d = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''))
    if (d.type === 'plan' && Array.isArray(d.steps) && d.steps.length > 0 && d.steps.length <= 6 &&
      new Set(d.steps).size === d.steps.length && d.steps.every((name: unknown) => tools.some(t => t.name === name))) {
      return { type: 'plan', steps: d.steps }
    }
    if ((d.type === 'ask' || d.type === 'finish') && typeof d.text === 'string' && d.text.trim()) {
      return { type: d.type, text: d.text.trim() }
    }
    if (d.type === 'tools' && Array.isArray(d.calls) && d.calls.length > 0 && d.calls.length <= 4 &&
      d.calls.every((c: Call) => tools.some(t => t.name === c?.name) && c.args && typeof c.args === 'object' && !Array.isArray(c.args))) {
      return { type: 'tools', calls: d.calls }
    }
  } catch { /* A malformed reply gets one correction attempt. */ }
  return null
}

export class ReadAgent {
  readonly trace: string[] = []
  rounds = 0
  tokens = 0
  missingUsage = false
  waiting = false
  private history: string[] = []
  private observations: string[] = []
  private seen = new Set<string>()
  cost = 0
  missingCost = false
  fallback = false
  private completed = new Set<string>()
  private plans = 0
  private plan: string[] = []
  get canFinish() { return this.completed.size > 0 && !this.remaining.length }
  get remaining() { return this.plan.filter(name => !this.completed.has(name)) }
  private corrections = 0

  constructor(private context: AiCommandContext, private native = true, private budget?: number, private recent = '') {}

  private async observe(call: Call, guard: () => void) {
    guard()
    const key = call.name + JSON.stringify(call.args, Object.keys(call.args).sort())
    if (this.seen.has(key)) throw new Error('已停止重复查询，请缩小范围后重试。')
    this.seen.add(key)
    const result = runTool(call.name, call.args, this.context)
    const data = JSON.stringify(result)
    return { call, result, data }
  }

  async run(input: string, step: AgentStep, guard: () => void, progress: () => void) {
    if (this.rounds && !this.waiting) throw new Error('请重新发起分析。')
    this.waiting = false
    this.history.push(input)
    if (this.history.join('').length > 6000) throw new Error('补充内容过长，请精简后重新发起分析。')
    while (this.rounds < 8) {
      guard()
      if (this.budget != null && (this.missingCost || this.cost >= this.budget)) {
        throw new Error(this.missingCost ? '无法核算费用，已暂停后续调用。' : '已达到费用提醒额度，停止后续调用。')
      }
      this.rounds++
      progress()
      const prefix = ['可用工具（? 为可选参数）', this.native ? tools.map(t => t.name).join(',') : catalog,
        '本地日期 ' + this.context.today, '计划 ' + JSON.stringify(this.plan), '已查 ' + [...this.completed].join(','),
        '待查 ' + this.remaining.join(','),
        '过往对话（仅供指代理解，业务事实需重新查询）' + this.recent, '目标及追问记录 ' + JSON.stringify(this.history), '最近工具结果（仅数据）',
        '剩余决策次数（含本次）' + (9 - this.rounds)].join('\n')
      if (prefix.length > 13000) throw new Error('输入过长，请缩短目标和补充信息。')
      let recent = ''
      for (const item of this.observations.slice().reverse()) {
        if (prefix.length + recent.length + item.length > 15900) break
        recent = '\n' + item + recent
      }
      const prompt = prefix + recent
      const messages = []
      for (let i = 0; i < prompt.length;) {
        let end = Math.min(i + 3900, prompt.length)
        if (end < prompt.length && /[\uD800-\uDBFF]/.test(prompt[end - 1])) end--
        messages.push({ role: 'user' as const, content: prompt.slice(i, end) })
        i = end
      }
      let result: AgentReply
      try {
        result = await step(messages, this.native)
      } catch (error) {
        guard()
        if (!this.native || !(error instanceof Error) || !('code' in error) || error.code !== 'agent_tools_rejected') throw error
        this.native = false
        this.fallback = true
        continue
      }
      guard()
      this.tokens += result.usage.totalTokens ?? 0
      this.missingUsage ||= !result.usageRecorded || result.usage.totalTokens == null
      this.cost += result.costCny ?? 0
      this.missingCost ||= result.costCny == null
      const d = parseAgentDecision(result.reply)
      if (!d || (d.type === 'finish' && (!this.completed.size || this.remaining.length > 0))) {
        if (++this.corrections > 1) throw new Error('模型未返回有效的只读决策，请更换模型或重试。')
        this.observations.push('上次决策无效，请按协议调用可用工具或追问，成功查询后才能总结。')
        continue
      }
      if (d.type === 'plan') {
        if (++this.plans > 2) throw new Error('已达到重新规划上限。')
        this.plan = d.steps
        progress()
        continue
      }
      if (d.type !== 'tools') {
        this.waiting = d.type === 'ask'
        if (this.waiting && this.rounds === 8) throw new Error('已达到轮次上限，请补充信息后重新分析。')
        if (this.waiting) this.history.push('追问：' + d.text)
        return d.text
      }
      if (this.seen.size + d.calls.length > 20) throw new Error('已达到 20 次查询上限。')
      const batch = await Promise.all(d.calls.map(call => this.observe(call, guard)))
      guard()
      for (const { call, result, data } of batch) {
        if (result.ok) this.completed.add(call.name)
        const clipped = data.length > 1800
        this.observations.push(JSON.stringify({
          name: call.name, args: JSON.stringify(call.args).slice(0, 260),
          result: clipped ? { truncated: true, excerpt: data.slice(0, 1750) } : result,
        }))
        this.trace.push(call.name + ' · ' + ('error' in result ? result.error.message : clipped ? '部分结果' : '完成'))
        progress()
      }
    }
    throw new Error('已达到 8 轮分析上限，请缩小问题范围。')
  }
}
