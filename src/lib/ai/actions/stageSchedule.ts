import type { PlannedSlot, Project } from '../../../types'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { taskSlots } from '../../plan'
import { schedulableProjects } from '../../schedulePlan'
import type { StagePlan } from './protocol'

export interface StageOptions {
  reminders: boolean
  schedule: boolean
  weekdays: boolean
  start: string
  end: string
}

// Preview and confirmation run the same deterministic allocation over the same snapshot.
export function stageSchedule(projects: readonly Project[], plan: StagePlan, today: string, options: StageOptions) {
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
  const order = { high: 0, medium: 1, low: 2 }
  const queue = plan.tasks.map((task,i) => ({ task, i, left: Math.ceil(task.estimatedHours * 4) }))
    .sort((a,b) => a.task.dueDate.localeCompare(b.task.dueDate) || order[a.task.priority] - order[b.task.priority])
  for (let offset = 1; offset <= 14; offset++) {
    const day = dateToDayNumber(today)! + offset
    const date = dateFromDayNumber(day)
    const weekday = new Date(day * 86400000).getUTCDay()
    if (options.weekdays && (weekday === 0 || weekday === 6)) continue
    if (date < project.startDate || date < stage.startDate) continue
    const stamp = (m: number) => date + 'T' + String(Math.floor(m/60)).padStart(2,'0') + ':' + String(m%60).padStart(2,'0')
    const occupied = busy.filter(s => s.start < stamp(end) && s.end > stamp(start))
    for (let m = start; m < end; m += 15) {
      const next = queue.find(q => q.left > 0 && q.task.dueDate >= date)
      if (!next) break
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
