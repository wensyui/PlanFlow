import { taskOrder } from '../../taskOrder'
import { dailyBreaks, type DailyBreak } from '../agent/preferences'
import type { PlannedSlot, Project } from '../../../types'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { taskSlots } from '../../plan'
import { schedulableProjects } from '../../schedulePlan'
import type { StagePlan } from './protocol'

export interface StageOptions {
  breaks?: DailyBreak[]
  reminders: boolean
  schedule: boolean
  weekdays: boolean
  start: string
  end: string
}

// Preview and confirmation run the same deterministic allocation over the same snapshot.
export function stageSchedule(projects: readonly Project[], plan: StagePlan, today: string, options: StageOptions) {
  return allocate(projects, plan, today, options, false)
}

function allocate(projects: readonly Project[], plan: StagePlan, today: string, options: StageOptions, flexible: boolean) {
  const slots: PlannedSlot[][] = plan.tasks.map(() => [])
  const missing = plan.tasks.map(() => 0)
  const result = { slots, missing, error: '' }
  if (!options.schedule) return result
  const clock = (value: string) => {
    if (!/^([01]\d|2[0-3]):(00|15|30|45)$/.test(value)) return -1
    return Number(value.slice(0,2)) * 60 + Number(value.slice(3))
  }
  const start = clock(options.start)
  const end = clock(options.end)
  if (start < 0 || end <= start) return { ...result, error: '请使用整刻时间，结束时间须晚于开始时间。' }
  const live = schedulableProjects(projects)
  const project = live.find(p => p.id === plan.projectId)
  const stage = project?.stages.find(s => s.id === plan.stageId)
  if (!project || !stage) return { ...result, error: '无法定位排程阶段。' }
  const busy = live.flatMap(p => p.stages.flatMap(s => s.tasks.flatMap(taskSlots)))
  const gate=taskOrder([{...project,stages:project.stages.slice(0,project.stages.indexOf(stage)+1)}],today)
  const queue = plan.tasks.map((task,i) => ({ task, i, left: Math.ceil(task.estimatedHours * 4) }))

  for (let offset = 1; offset <= 14; offset++) {
    const day = dateToDayNumber(today)! + offset
    const date = dateFromDayNumber(day)
    const weekday = new Date(day * 86400000).getUTCDay()
    if (options.weekdays && (weekday === 0 || weekday === 6)) continue
    if (date < project.startDate || date < stage.startDate) continue
    if ((stage.endDate && date > stage.endDate) || (project.endDate && date > project.endDate)) break
    const stamp = (m: number) => date + 'T' + String(Math.floor(m/60)).padStart(2,'0') + ':' + String(m%60).padStart(2,'0')
    const occupied = busy.filter(s => s.start < stamp(end) && s.end > stamp(start))
    occupied.push(...dailyBreaks(date, options.breaks))
    for (let m = start; m < end; m += 15) {
      const next = queue.find(q => q.left > 0)
      if (!next || (!flexible && next.task.dueDate < date)) break
      if (gate.pending(project.id,stamp(m))) continue
      const from = stamp(m), to = stamp(m+15)
      if (occupied.some(s => s.start < to && s.end > from)) continue
      const list = slots[next.i]
      const last = list[list.length - 1]
      if (last?.end === from) last.end = to
      else list.push({ start: from, end: to })
      next.left--
    }
  }
  for (const row of queue) missing[row.i] = row.left / 4
  if (missing.some(h => h > 0)) result.error = '截止前空档不足，请调整日期、工时或时间窗，或关闭自动排程。'
  return result
}

export const stageTitleKey = (title: string) => title.normalize('NFKC').replace(/\s/g,'').toLowerCase()

export type StageRow = { checked: boolean; task: StagePlan['tasks'][number] }

// Only change the draft. Never reduce estimated work, widen availability or move the project deadline.
export function reviewStage(projects: readonly Project[], plan: StagePlan, rows: StageRow[], today: string, options: StageOptions) {
  const project = projects.find(p => p.id === plan.projectId)
  const stage = project?.stages.find(s => s.id === plan.stageId)
  const notes: string[] = []
  const result = { rows: rows.map(row => ({ ...row, task: { ...row.task } })), notes, shortage: 0 }
  if (!stage || !project) return result
  const first = [today, project.startDate, stage.startDate].filter(Boolean).sort().pop()!
  const last = [project.endDate, stage.endDate].filter(Boolean).sort()[0]
  if (last && first > last) return result
  const seen = new Set(project.stages.flatMap(s => s.tasks.map(t => stageTitleKey(t.title))))
  for (const row of result.rows) {
    if (!row.checked) continue
    const t = row.task
    const key = stageTitleKey(t.title)
    if (!key) continue
    if (seen.has(key)) {
      row.checked = false
      notes.push('同名任务已取消勾选：' + t.title)
      continue
    }
    seen.add(key)
    const date = t.dueDate
    if (date && date < first) t.dueDate = first
    if (last && date > last) t.dueDate = last
    if (date !== t.dueDate) notes.push(t.title + ' 超出日期范围，' + date + ' → ' + t.dueDate)
  }
  const tasks = result.rows.filter(row => row.checked).map(row => row.task)
  if (!options.schedule || !tasks.length || tasks.some(t => !t.title.trim() || !t.dueDate || !(t.estimatedHours > 0))) return result
  const draft = { ...plan, tasks }
  const original = stageSchedule(projects, draft, today, options)
  if (!original.missing.some(Boolean)) return result
  // Keep the project sequence but allow overflow into the next available day.
  const trial = allocate(projects, draft, today, options, true)
  result.shortage = trial.missing.reduce((sum,h) => sum + h, 0)
  if (trial.error) return result
  const revised = tasks.map((task,i) => {
    const list = trial.slots[i]
    const finish = list[list.length - 1].end.slice(0,10)
    return { ...task, dueDate: finish > task.dueDate ? finish : task.dueDate }
  })
  if (stageSchedule(projects, { ...draft, tasks: revised }, today, options).error) return result
  tasks.forEach((task,i) => {
    if (task.dueDate === revised[i].dueDate) return
    notes.push(task.title + ' 原截止前空档不足，' + task.dueDate + ' → ' + revised[i].dueDate)
    task.dueDate = revised[i].dueDate
  })
  return result
}
