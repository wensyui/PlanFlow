import { dailyBreaks } from './preferences'
import type { AiChatContextPayload } from '../chatContextProtocol'
import type { Project } from '../../../types'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { taskSlots } from '../../plan'
import { formatHours } from '../../actualHours'
import { buildSchedulePlan } from '../../schedulePlan'
import { projectTaskRefs, readProjects, taskSources } from '../commands/selectors'
import type { AiActionProposal, AiScheduleBlock, TaskBatch } from '../actions/protocol'

export type ActionGoal = 'risk' | 'overdue' | 'relief' | 'tomorrow' | 'extend' | 'expand'
export interface StageFeedback {
  tasks: import('../actions/protocol').StagePlan['tasks']
  options: import('../actions/stageSchedule').StageOptions
  issue: string
  missingHours: number[]
  shortage: number
  corrections: string[]
  request: string
}
export interface NextStep {
  review?: { proposalId: string; feedback: StageFeedback }
  goal: ActionGoal
  schedule?: boolean
  projectId?: string
  taskId?: string
  stageId?: string
  date?: string
  window?: string
}
type Choice = { label: string; step: NextStep }
export type NextResult = { title: string; choices: Choice[] } | { question: string; action?: AiActionProposal }

export function actionGoal(text: string, previous: string): ActionGoal | undefined {
  const input = text.replace(/[，。！!\s]/g, '')
  if (/^(?:那|请|帮我|给我|再|先|就|把|将|一下)*(?:处理|调整|重新安排|解决)(?:一下|这些|今天的|所有|已)*(?:逾期|过期)(?:的)?任务$/.test(input)) return 'overdue'
  if (/^(?:那|请|帮我|给我|再|先)*(?:给明天安排任务|安排一下明天的任务|安排明天的?任务|安排明天|规划明天的?任务|明天怎么排)$/.test(input)) return 'tomorrow'
  if (/^(?:最近太忙了?|我太忙了?)?(?:那|请|帮我|给我|先)*(?:减负|减轻负担|减少工作量)(?:一下)?$/.test(input)) return 'relief'
  if (/^(?:那|请|帮我|给我|先|继续)*(?:优化|调整|处理)(?:一下)?(?:风险最高|最危险)的?项目$/.test(input)) return 'risk'
  if (/^(?:请|帮我)?(?:规划阶段任务|批量补充阶段任务|规划这个阶段的任务)(?:(?:并|同时)?(?:自动)?(?:排程|安排时间)(?:并设置提醒)?)?$/.test(input)) return 'expand'
  if (!previous) return
  if (/^(?:那|你|请|帮我|给我|先|继续)*(?:完善|补充)(?:一下)?(?:这个|该)项目(?:的任务)?$/.test(input)) return 'extend'
  if (/^(?:那|你|请|帮我|给我|先|就|按你的建议)*(调整|处理|安排)(一下|下)?(这个项目|这些任务|吧)?$/.test(input)) {
    if (/危险|风险|建议先检查/.test(previous)) return 'risk'
    if (/逾期/.test(previous)) return 'overdue'
    if (/空档|空闲|明天/.test(previous)) return 'tomorrow'
  }
}

const clock = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
const order = { high: 0, medium: 1, low: 2 }

export function nextAction(projects: Project[], today: string, step: NextStep, preferences?: import('./preferences').PlanningPreferences): NextResult {
  const { goal, projectId, taskId } = step
  const ask = (title: string, choices: Choice[] = []) => ({ title, choices })
  const choice = (label: string, patch: Partial<NextStep>) => ({ label, step: { ...step, ...patch } })
  const active = readProjects({ projects }, false).filter(p => p.status === 'active' || p.status === 'todo')
  const project = active.find(p => p.id === projectId)
  if (projectId && !project) return ask('项目状态已改变，请重新分析。')
  if (!project && (goal === 'risk' || goal === 'extend' || goal === 'expand')) {
    return ask('选择要调整的项目', active.map(p => choice(p.title, { projectId: p.id })))
  }
  const all = projectTaskRefs(goal === 'tomorrow'
    ? taskSources({projects}).filter(p => p.status === 'active' || p.status === 'todo')
    : active)
  const refs = all.filter(r => (!project || r.project.id === project.id) && ['doing', 'todo'].includes(r.task.status))
    .sort((a,b) => (a.task.dueDate || '9999').localeCompare(b.task.dueDate || '9999') || order[a.task.priority] - order[b.task.priority])
  const tomorrow = dateFromDayNumber(dateToDayNumber(today)! + 1)
  const scope = project ? '「' + project.title + '」' : ''
  if ((goal === 'extend' || goal === 'expand') && project) {
    const stage = project.stages.find(s => s.id === step.stageId)
    if (!stage) return ask('选择需要补充任务的阶段', project.stages.map(s => choice(s.title, { stageId: s.id })))
    if (goal === 'expand' && step.review) {
      return { question: '请复核项目' + scope + '的「' + stage.title + '」阶段方案，结合检查结果重新拆分任务、估算工时与调整期限。' + step.review.feedback.request }
    }
    if (goal === 'expand') return { question: (step.schedule ? '自动排程并设置到期提醒。' : '') + '分析项目' + scope + '的「' + stage.title + '」阶段缺口，结合已有任务及期限补充一组任务，估算工时、优先级和截止日期。' }
    return { question: '请为项目' + scope + '的「' + stage.title + '」阶段补充一项任务，建议截止日期和优先级。' }
  }
  if (goal === 'tomorrow') {
    const available = refs.filter(({ task }) => !taskSlots(task).length && (!task.startDate || task.startDate <= tomorrow))
    if (!available.length) return ask(scope + '没有明天可安排的未排期任务。已有排程保持不变。')
    if (!step.window || !/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(step.window)) {
      const windows = new Set(['09:00-12:00','14:00-18:00','19:00-21:00'])
      const preferred = preferences && preferences.start + '-' + preferences.end
      if (preferred) windows.delete(preferred)
      return ask(scope + '明天什么时候有空？也可输入 10:00-12:30。', [
        ...(preferred ? [choice('常用时段 · ' + preferred, {window:preferred})] : []),
        ...Array.from(windows, window => choice(window, {window})),
      ])
    }
    const [start, end] = step.window.split('-')
    if (start >= end) return ask('结束时间需要晚于开始时间，请重新输入。')
    const stamp = (m: number) => tomorrow + 'T' + clock(m)
    const occupied = projectTaskRefs(taskSources({ projects })).flatMap(({ task }) => taskSlots(task))
    occupied.push(...dailyBreaks(tomorrow, preferences?.breaks))
    const blocks: AiScheduleBlock[] = []
    const limit = minutes(end)
    let cursor = Math.ceil(minutes(start) / 15) * 15
    for (const ref of available) {
      const { task } = ref
      let remaining = Math.ceil(((task.estimatedHours || 0) - (task.actualHours || 0)) * 4)
      if (remaining <= 0) continue
      while (remaining > 0 && cursor + 15 <= limit && blocks.length < 20) {
        const from = stamp(cursor)
        cursor += 15
        const to = stamp(cursor)
        if (occupied.some(slot => slot.start < to && slot.end > from)) continue
        const last = blocks[blocks.length - 1]
        if (last?.taskId === task.id && last.end === from) last.end = to
        else blocks.push({ projectId: ref.project.id, stageId: ref.stage.id, taskId: task.id, start: from, end: to })
        remaining--
      }
    }
    if (!blocks.length) return ask('没有能安排的 15 分钟空档或任务缺少剩余估时。可输入其他时段。')
    const changes = { date: tomorrow, windows: [{ start, end }], blocks }
    const check = buildSchedulePlan(projects, changes)
    if (!check.ok) return ask(check.error)
    return { question: '安排' + scope + '明天 ' + step.window + ' 的任务，按截止日和优先级填入空档，保留已有排程。', action: { type: 'schedule.plan', target: {}, changes } }
  }
  const eligible = refs.filter(({task}) => goal === 'overdue' ? task.dueDate && task.dueDate < today
    : goal === 'relief' ? task.priority !== 'high' && task.dueDate && task.dueDate <= dateFromDayNumber(dateToDayNumber(today)! + 6) && !taskSlots(task).length : true)
  const ref = eligible.find(r => r.task.id === taskId)
  if (taskId && !ref) return ask('该任务状态已变化，请重新选择。')
  if (!ref) {
    const choices = eligible.map(({project,task}) => choice(project.title + ' · ' + task.title + ' · ' + (task.dueDate || '无截止日') +
      (task.estimatedHours ? ' · 估时 ' + formatHours(task.estimatedHours) + 'h' : ''), { taskId: task.id }))
    if (goal === 'risk') choices.unshift(choice('优先安排明天的空档', { goal: 'tomorrow' }), choice('补充阶段任务', { goal: 'extend' }))
    const dueSoon = refs.filter(({task}) => task.dueDate && task.dueDate <= dateFromDayNumber(dateToDayNumber(today)! + 6))
    const hours = dueSoon.reduce((total, {task}) => total + Math.max(0, (task.estimatedHours || 0) - (task.actualHours || 0)), 0)
    const workload = '含逾期在内，未来 7 天内到期 ' + dueSoon.length + ' 项，已知剩余估时 ' + formatHours(hours) + 'h。'
    return ask(!choices.length ? '当前没有符合条件的任务。' : goal === 'risk' ? scope + '选择排程、补充任务或调整单项截止日'
      : goal === 'relief' ? workload + '选择可延期的非高优先级任务，已排期任务已排除' : '先处理哪项逾期任务？按截止日期排序', choices)
  }
  const { task } = ref
  const base = Math.max(dateToDayNumber(today)!, dateToDayNumber(task.dueDate) ?? 0, (dateToDayNumber(task.startDate) ?? 0) - 1)
  if (!step.date) return ask('「' + task.title + '」原截止日 ' + (task.dueDate || '未设置') + '，选择新日期或输入 YYYY-MM-DD。',
    [1,3,7].map(offset => { const date = dateFromDayNumber(base + offset); return choice(date, { date }) }))
  if (dateToDayNumber(step.date) === null || step.date < today || step.date < task.startDate || step.date === task.dueDate || (goal === "relief" && step.date < task.dueDate)) return ask('新日期无效、没有变化或早于任务开始日，请重新输入。')
  return { question: '将项目「' + ref.project.title + '」任务「' + task.title + '」的截止日期改为 ' + step.date,
    action: { type: 'task.update', target: { taskId: task.id, stageId: ref.stage.id, projectId: ref.project.id }, changes: { dueDate: step.date } } }
}

export function stageContext(projects: Project[], step: NextStep, preferences?: import('./preferences').PlanningPreferences): AiChatContextPayload {
  const project = readProjects({ projects }, false).find(p => p.id === step.projectId)
  const stage = project?.stages.find(s => s.id === step.stageId)
  if (!project || !stage) throw new Error('目标阶段已变化，请重新选择')
  const tasks = [...stage.tasks].sort((a,b) => Number(a.status === 'done') - Number(b.status === 'done'))
  return {
    version: 1, generatedAt: new Date().toISOString(), truncated: tasks.length > (step.review ? 20 : 40),
    commands: [{ source: 'query_action_targets', data: {
      ...(preferences ? { planningPreferences: preferences } : {}),
      project: project.title.slice(0,100), projectEnd: project.endDate,
      stage: stage.title.slice(0,100), stageEnd: stage.endDate,
      ...(step.goal === 'expand' ? {
        ...(step.review ? { review: step.review.feedback.tasks.length <= 5 ? step.review.feedback : {
          ...step.review.feedback,
          tasks: step.review.feedback.tasks.map(t => ({ ...t, reason: t.reason.slice(0,60) })),
          corrections: step.review.feedback.corrections.slice(0,5),
        } } : {}),
        stageStart: stage.startDate, projectStart: project.startDate,
        remainingHours: tasks.reduce((sum,t) => sum + (t.status === 'done' ? 0 : Math.max(0, (t.estimatedHours || 0) - (t.actualHours || 0))), 0),
        otherTasks: project.stages.filter(s => s.id !== stage.id).flatMap(s => s.tasks.map(t => t.title.slice(0,60))).slice(0,step.review ? 16 : 40),
      } : {}),
      tasks: tasks.slice(0,step.review ? 20 : 40).map(t => ({ title: t.title.slice(0,90), status: t.status, dueDate: t.dueDate })),
    } }],
  }
}

export function suggestTaskBatch(projects: readonly Project[], today: string, question: string): TaskBatch | string | undefined {
  const text = question.trim().replace(/^(?:请帮我|请|帮我)/, '').replace(/[。！!]+$/, '')
  const legacy = /^批量(?:调整任务|延期逾期任务|调整逾期任务|延期逾期任务到明天)$/.test(text)
  const match = text.match(/^(?:把|将)?(?:项目)?(?:「([^」]+)」|“([^”]+)”|([^「」“”]+?))的(?:所有|全部)?(逾期)?任务(?:批量)?(?:顺延|延期|推迟)\s*(\d+)\s*(工作日|天)(?:[，, ]*跳过周末)?$/)
  if (!legacy && !match) return
  const days = match ? Number(match[5]) : 1
  if (days < 1 || days > 365) return '请指定 1 到 365 天的顺延时间。'
  const weekdays = match?.[6] === '工作日' || text.endsWith('跳过周末')
  const overdue = match ? !!match[4] : text.includes('逾期')
  let scope = readProjects({ projects }, false).filter(p => ['active', 'todo'].includes(p.status))
  if (match) {
    const title = (match[1] || match[2] || match[3]).trim()
    scope = scope.filter(p => p.title === title)
    if (scope.length !== 1) return scope.length ? '有多个同名项目，请先区分项目名称。' : '未找到对应的进行中或待开始项目，请核对完整项目名。'
  }
  const tasks = projectTaskRefs(scope).filter(({ task }) => ['doing','todo'].includes(task.status) &&
    dateToDayNumber(task.dueDate) !== null && (!overdue || task.dueDate < today))
    .sort((a,b) => a.task.dueDate.localeCompare(b.task.dueDate)).slice(0, 8)
  return { type: 'task.batch', actions: tasks.map(({ project, stage, task }) => {
    const dueDate = shiftedDate(task.dueDate < today ? today : task.dueDate, days, weekdays)
    return { type: 'task.update', target: { projectId: project.id, stageId: stage.id, taskId: task.id },
      changes: { dueDate } }
  }) }
}

function shiftedDate(base: string, days: number, weekdays: boolean) {
  let day = dateToDayNumber(base)!
  for (let left = days; left > 0;) {
    day++
    const weekday = new Date(day * 86400000).getUTCDay()
    if (!weekdays || (weekday !== 0 && weekday !== 6)) left--
  }
  return dateFromDayNumber(day)
}

export function reviseTaskBatch(projects: readonly Project[], today: string, question: string, actions: AiActionProposal[]): TaskBatch | string | undefined {
  const text = question.trim().replace(/^(?:请|帮我)/, '').replace(/[。！!]+$/, '')
  const shift = text.match(/^(?:全部|都)?(改成|改为|调整为|再顺延|再延后|再推迟|再延期)\s*(\d+)\s*(天|工作日)(?:[，, ]*跳过周末)?$/)
  const priority = text.match(/^(?:全部|都|统一)?(?:优先级)?(?:改成|改为|调为|设为)(高|中|低)优先级$/)
  if (!shift && !priority) return
  if (!actions.length) return '请先在上张卡片中勾选要调整的任务。'
  const days = Number(shift?.[2])
  if (shift && (days < 1 || days > 365)) return '请指定 1 到 365 天的顺延时间。'
  const refs = projectTaskRefs(readProjects({ projects }, false))
  const revised: AiActionProposal[] = []
  for (const action of actions) {
    const { projectId, stageId, taskId } = action.target
    const ref = refs.find(r => r.project.id === projectId && r.stage.id === stageId && r.task.id === taskId)
    if (!ref || !['active','todo'].includes(ref.project.status) || !['todo','doing'].includes(ref.task.status) ||
        !ref.task.dueDate || !action.changes.dueDate) return '任务状态或日期已变化，请重新生成批量预览。'
    const changes = { ...action.changes }
    if (priority) changes.priority = priority[1] === '高' ? 'high' : priority[1] === '低' ? 'low' : 'medium'
    if (shift) {
      const base = shift[1].startsWith('再') ? action.changes.dueDate : ref.task.dueDate
      changes.dueDate = shiftedDate(base < today ? today : base, days, shift[3] === '工作日' || text.endsWith('跳过周末'))
    }
    revised.push({ ...action, changes })
  }
  return { type: 'task.batch', actions: revised }
}
