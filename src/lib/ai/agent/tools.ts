import { dailyBreaks, type DailyBreak } from './preferences'
import { dateFromDayNumber, dateToDayNumber, isDateString, localDateTimeString } from '../../../date'
import { getPlanMeta } from '../../meta'
import { computePeriodMetrics } from '../../statsMetrics'
import { executeCommand, listCommands, type AiCommandContext, type AiCommandMetadata, type AiCommandParameterSchema } from '../commands'
import { inboxId } from '../../inbox'
import { clipText, projectTaskRefs, taskSources, taskIntervals, taskView } from '../commands/selectors'

const dates: AiCommandParameterSchema[] = ['dateFrom', 'dateTo'].map((name, i) => ({
  name, required: true, type: 'date', description: (i ? '结束' : '开始') + '日期（含），最长 62 天',
}))
const project: AiCommandParameterSchema = { name: 'projectId', type: 'string', required: false, description: '限定项目 ID' }
const extra: AiCommandMetadata[] = [
  { name: 'task_detail', description: '读取任务工时、步骤、注意事项及验收标准', permission: 'plan:read',
    parameters: [{ name: 'taskId', type: 'string', required: true, description: '任务 ID' }] },
  { name: 'project_load', description: '汇总未完成任务、剩余估时和逾期数，按项目任务与临时任务分别统计；不指定项目时包含收集箱', permission: 'plan:read', parameters: [project] },
  { name: 'history_hours', description: '周期内已结束计时、专注和实际工时，包含归档历史', permission: 'plan:read', parameters: [...dates, project] },
  { name: 'review_history', description: '按周起始日查询复盘摘要，最近五条', permission: 'plan:read', parameters: [...dates, project] },
  { name: 'available_time', description: '每日指定连续时间窗内扣除未完成项目任务、临时任务排程和固定休息，重要日本身不占时间，计算空闲分钟和区间，含周末，结束时间允许24:00，不知道时间窗时先追问',
    permission: 'plan:read', parameters: [...dates, ...['start', 'end'].map((name, i) => ({
      name, type: 'string' as const, required: true, description: (i ? '结束' : '开始') + '时间 HH:mm',
    }))] },
]
export const agentTools = [...listCommands().filter(t => t.permission === 'plan:read' && t.name !== 'query_action_targets'), ...extra]

export const nativeTools = agentTools.map(t => ({
  type: 'function',
  function: {
    name: t.name, description: t.description,
    parameters: {
      type: 'object', additionalProperties: false,
      required: t.parameters.filter(p => p.required).map(p => p.name),
      properties: Object.fromEntries(t.parameters.map(p => [p.name, {
        type: p.type === 'date' || p.type === 'enum' ? 'string' : p.type,
        description: p.description, enum: p.values, minimum: p.minimum, maximum: p.maximum,
      }])),
    },
  },
}))

function availability(context: AiCommandContext, first: number, last: number, start: string, end: string, breaks: DailyBreak[]) {
  const intervals = projectTaskRefs(taskSources(context)).filter(r => r.task.status !== 'done')
    .flatMap(r => taskIntervals(r.task)).sort((a, b) => a.start - b.start)
  let freeMinutes = 0
  let longestGapMinutes = 0
  const days = []
  for (let i = first; i <= last; i++) {
    const date = dateFromDayNumber(i)
    let cursor = Date.parse(date + 'T' + start)
    const until = Date.parse(date + 'T' + end)
    const gaps: string[] = []
    let minutes = 0
    function gap(to: number) {
      if (to <= cursor) return
      minutes += (to - cursor) / 60000
      longestGapMinutes = Math.max(longestGapMinutes, (to - cursor) / 60000)
      gaps.push([cursor, to].map(t => t === until ? end : localDateTimeString(new Date(t)).slice(11, 16)).join('–'))
    }
    const reserved = dailyBreaks(date, breaks).map(b => ({start:Date.parse(b.start), end:Date.parse(b.end)}))
    for (const block of [...intervals, ...reserved].sort((a,b) => a.start - b.start)) {
      if (block.start >= until) break
      if (block.end <= cursor) continue
      gap(block.start)
      cursor = block.end
    }
    gap(until)
    freeMinutes += minutes
    days.push({ date, minutes, gaps })
  }
  return { freeMinutes, longestGapMinutes, days, excludedDailyBreaks: breaks }
}

export function runTool(command: string, args: Record<string, unknown>, context: AiCommandContext, breaks: DailyBreak[] = []) {
  const tool = agentTools.find(t => t.name === command)
  const fail = (message: string) => ({ ok: false as const, command, error: { message } })
  const ok = (data: unknown) => ({ ok: true as const, command, data })
  if (!tool || !context.permissions.has('plan:read')) return fail('工具不可用')
  if (!extra.includes(tool)) return executeCommand(command, args, context)
  if (Object.keys(args).some(k => !tool.parameters.some(p => p.name === k))) return fail('存在未知参数')
  for (const p of tool.parameters) {
    const v = args[p.name]
    if (!p.required && v === undefined) continue
    if (typeof v !== 'string' || !v.trim() || v.length > 128 || (p.type === 'date' && !isDateString(v))) return fail('参数错误：' + p.name)
  }
  const historical = command === 'history_hours' || command === 'review_history'
  const projects = taskSources(context, historical).filter(p => !args.projectId || p.id === args.projectId)
  if (args.projectId && !projects.length) return fail('未找到项目')
  if (command === 'task_detail') {
    const ref = projectTaskRefs(projects).find(r => r.task.id === args.taskId)
    if (!ref) return fail('未找到任务')
    const t = ref.task
    return ok({ ...taskView(ref), description: clipText(t.description), criteria: clipText(t.completionCriteria),
      steps: t.steps.slice(0, 8).map(s => clipText(s, 80)), cautions: t.cautions.slice(0, 4).map(s => clipText(s, 80)) })
  }
  if (command === 'project_load') {
    const tasks = projectTaskRefs(projects).filter(r => r.task.status !== 'done').map(taskView)
    const summarize = (rows: typeof tasks) => ({
      unfinished: rows.length, overdue: rows.filter(t => t.dueDate && t.dueDate < context.today).length,
      missingEstimate: rows.filter(t => !t.estimatedHours).length,
      exhaustedEstimate: rows.filter(t => t.estimatedHours > 0 && t.actualHours >= t.estimatedHours).length,
      remainingHours: rows.reduce((n,t) => n + Math.max(0,t.estimatedHours - t.actualHours),0),
      estimatedHours: rows.reduce((n,t) => n + t.estimatedHours,0), actualHours: rows.reduce((n,t) => n + t.actualHours,0),
    })
    return ok({ ...summarize(tasks), inbox: summarize(tasks.filter(t => t.projectId === inboxId)),
      projectTasks: summarize(tasks.filter(t => t.projectId !== inboxId)) })
  }
  const { dateFrom, dateTo, start, end } = args as Record<string, string>
  const first = dateToDayNumber(dateFrom)!
  const last = dateToDayNumber(dateTo)!
  if (last < first || last - first >= 62) return fail('查询范围应为 1 至 62 天')
  if (command === 'available_time') {
    if (![start, ...(end === '24:00' ? [] : [end])].every(v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) || start >= end) return fail('请指定同一天的有效起止时间')
    return ok(availability(context, first, last, start, end, breaks))
  }
  const meta = getPlanMeta([...context.projects])
  const matches = (x: { projectId?: string }) => !args.projectId || x.projectId === args.projectId
  if (command === 'review_history') {
    const rows = meta.reviews.filter(r => matches(r) && r.weekStart >= dateFrom && r.weekStart <= dateTo)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
    return ok({ count: rows.length, items: rows.slice(0, 5).map(r => ({ week: r.weekStart, done: clipText(r.done, 60),
      unfinished: clipText(r.unfinished, 60), reasons: clipText(r.reasons, 60), next: clipText(r.next, 60) })) })
  }
  const { timerHours, focusHours, actualHours } = computePeriodMetrics(projects, meta.timeEntries.filter(matches), meta.focusSessions.filter(matches),
    { kind: 'week', start: dateFrom, endExclusive: dateFromDayNumber(last + 1), days: last - first + 1, label: '', isCurrent: false })
  return ok({ timerHours, focusHours, actualHours })
}
