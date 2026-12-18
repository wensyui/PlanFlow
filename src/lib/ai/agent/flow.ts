import type { ReadAgent } from './runtime'
import type { PlanGoal } from './clarification'

type Phase = 'idle' | 'clarifying' | 'connecting' | 'reading' | 'streaming' | 'preview' | 'complete' | 'cancelled' | 'failed'
type Route = 'analysis' | 'semantic' | 'stream'
export interface AgentRun {
  controller: AbortController
  goal: string
  question: string
  inputs: string[]
  route: Route
  reader?: ReadAgent
  plan?: PlanGoal
  proposal?: string
  response: string
}

// One instance per mounted account. A cancelled request can never settle a later turn.
export class AgentFlow {
  phase: Phase = 'idle'
  private current?: AgentRun
  private paused?: AgentRun
  private preview?: AgentRun
  draft?: PlanGoal
  get busy() { return !!this.current }
  get reader() { return this.paused?.reader }
  get previewId() { return this.preview?.proposal }
  get priorPlan() { return this.draft ?? this.preview?.plan }
  get reading() { return !!this.current && this.current.route !== 'stream' }

  ask(goal: PlanGoal) {
    this.reset()
    this.draft = goal
    this.phase = 'clarifying'
  }

  begin(question: string, route: Route, plan?: PlanGoal): AgentRun {
    if (this.busy) throw new Error('当前请求尚未结束')
    const previous = this.paused
    if (!plan) this.preview = undefined
    this.paused = undefined
    this.draft = undefined
    this.phase = 'connecting'
    return this.current = {
      controller: new AbortController(), question, route, plan, response: '',
      goal: previous?.goal ?? question, reader: previous?.reader,
      inputs: [...(previous?.inputs ?? []), question],
    }
  }

  owns(run: AgentRun) { return this.current === run }
  connected(run: AgentRun) {
    if (!this.owns(run) || run.controller.signal.aborted) return false
    this.phase = run.route === 'stream' ? 'streaming' : 'reading'
    return true
  }

  retryText(run: AgentRun) {
    const text = run.inputs.join('，补充要求：')
    return text.length <= 4000 ? text : run.goal
  }

  finish(run: AgentRun, outcome: 'complete' | 'cancelled' | 'failed') {
    if (!this.owns(run)) return
    this.current = undefined
    this.phase = outcome
    if (outcome === 'failed' && run.plan) this.ask({ ...run.plan, ask: '生成失败，可修改要求或重试' })
    if (outcome !== 'complete') return
    if (run.reader?.waiting) {
      this.paused = run
      this.phase = 'clarifying'
    } else if (run.proposal) {
      this.preview = run
      this.phase = 'preview'
    } else if (run.plan && /补充|需要确认|请确认|[？?]/.test(run.response)) {
      this.ask({ ...run.plan, ask: run.response.slice(0, 160) })
    }
  }

  resolve(id: string | undefined, applied: boolean) {
    if (id && this.preview?.proposal === id) {
      this.preview = undefined
      if (this.current) return
      this.phase = applied ? 'complete' : 'cancelled'
    }
  }

  reset() {
    this.current?.controller.abort()
    this.current = this.paused = this.preview = undefined
    this.draft = undefined
    this.phase = 'cancelled'
  }
}
