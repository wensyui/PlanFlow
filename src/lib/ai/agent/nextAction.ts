import {taskOrder,remainingMinutes} from '../../taskOrder'
import { parseAiActionProposal } from '../actions/protocol'
import { dailyBreaks, type PlanningPreferences } from './preferences'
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
  taskRefs?: ScheduleRef[]
  needsDate?: boolean
}
type Choice = { label: string; step: NextStep }
export type NextResult = { title: string; choices: Choice[] } | { question: string; action?: AiActionProposal; scheduleScope?: ScheduleRef[] }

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

// Preserve gaps between windows. Never interpret alternatives ("或") as additive.
export function scheduleRanges(text: string) {
  const ranges: string[] = []
  const rest = text.replace(/：/g, ':').replace(/(\d{1,2}:\d\d)\s*(?:到|至|-|–|~|～)\s*(\d{1,2}:\d\d)/g,
    (_, start: string, end: string) => {
      ranges.push(start.padStart(5,'0') + '-' + end.padStart(5,'0'))
      return '\u0000'
    }).replace(/\u0000(?:[\s，,、和及；;]*\u0000)*/g,'')
  return { rest, window: ranges.join('、'), count: ranges.length }
}

export function scheduleDetails(input: string, today: string, follow = false): Partial<NextStep> | undefined {
  const ranges = scheduleRanges(input)
  let text = ranges.rest.replace(/[\s，,。！!]/g, '')
  const day = text.match(/今天|明天|后天|\d{4}-\d\d-\d\d/)?.[0]
  if (day) text = text.replace(day, '')
  if (follow) {
    if (!/^(?:请|帮我|请帮我)?(?:(?:把这些任务|将这些任务|这些任务|按刚才的结果|按刚才的建议|按上面的结果)(?:安排|排程|排期)(?:到|在|一下|任务)?|(?:安排|排程|排期)(?:这些任务|刚才的任务|上述任务))$/.test(text)) return
  } else if ((!day && !ranges.count) || !/^(?:改到|改为|换到|改成)?$/.test(text)) return
  const date = day && (day.includes('-') ? day : dateFromDayNumber(dateToDayNumber(today)! + ['今天','明天','后天'].indexOf(day)))
  return {
    ...(date ? { date, needsDate: false } : follow ? { needsDate: true } : {}),
    ...(ranges.count ? { window: ranges.window } : {}),
  }
}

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
  const tomorrow = goal === 'tomorrow' && step.date ? step.date : dateFromDayNumber(dateToDayNumber(today)! + 1)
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
    const selected = step.taskRefs
    const scoped = selected ? refs.filter(r => selected.some(q =>
      q.projectId === r.project.id && q.stageId === r.stage.id && q.taskId === r.task.id)) : refs
    if (selected && (!selected.length || scoped.length !== selected.length)) return ask('查询中的任务状态已变化，请重新查询或指定任务。')
    if (step.needsDate || dateToDayNumber(tomorrow) === null || tomorrow < today) {
      return ask(step.needsDate ? '把查询到的任务安排在哪一天？' : '请选择今天或之后的有效日期。',
        ['今天','明天','后天'].map((label, i) => choice(label, { date: dateFromDayNumber(dateToDayNumber(today)! + i), needsDate: false })))
    }
    const dayLabel = step.date ?? '明天'
    const available = scoped.filter(({ task }) => remainingMinutes(task,today)>0 && (!task.startDate || task.startDate <= tomorrow))
    if (!available.length) return ask(scope + '没有' + dayLabel + '需要补排的任务。已有排程保持不变。')
    if (!step.window) {
      const windows = new Set(['09:00-12:00','14:00-18:00','19:00-21:00'])
      const preferred = preferences && preferences.start + '-' + preferences.end
      if (preferred) windows.delete(preferred)
      return ask(scope + dayLabel + '什么时候有空？可输入多个时段，例如 09:00-11:00、14:00-16:00。', [
        ...(preferred ? [choice('常用时段 · ' + preferred, {window:preferred})] : []),
        ...Array.from(windows, window => choice(window, {window})),
      ])
    }
    const parts = step.window.split('、').sort()
    if (parts.length > 8) return ask('一次最多提供 8 个可用时间窗口。')
    const windows: { start: string; end: string }[] = []
    for (const part of parts) {
      if (!/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(part)) return ask('请输入有效的时段，例如 09:00-11:00。')
      const [start,end] = part.split('-')
      if (start >= end) return ask('结束时间需要晚于开始时间，请重新输入。')
      const last = windows[windows.length - 1]
      if (!last || start > last.end) windows.push({ start, end })
      else if (end > last.end) last.end = end
    }
    const stamp = (m: number) => tomorrow + 'T' + clock(m)
    const occupied = projectTaskRefs(taskSources({ projects })).flatMap(({ task }) => taskSlots(task))
    occupied.push(...dailyBreaks(tomorrow, preferences?.breaks))
    const blocks: AiScheduleBlock[] = []
    const free: number[] = []
    for (const {start, end} of windows) {
      for (let t = Math.ceil(minutes(start) / 15) * 15; t + 15 <= minutes(end); t += 15) {
        const from = stamp(t), to = stamp(t + 15)
        if (!occupied.some(slot => slot.start < to && slot.end > from)) free.push(t)
      }
    }
    const orderGate=taskOrder(projects,today)
    const queue=available.map(ref=>({ref,left:remainingMinutes(ref.task,today)/15}))
    for(const t of free){
      const from=stamp(t),to=stamp(t+15)
      const item=queue.find(({ref,left})=>left>0&&!orderGate.blocker(ref.project.id,ref.task.id,from))
      if(!item) continue
      const {ref}=item
      const last=blocks[blocks.length-1]
      if(last?.taskId===ref.task.id&&last.end===from) last.end=to
      else {
        if(blocks.length>=20) break
        blocks.push({projectId:ref.project.id,stageId:ref.stage.id,taskId:ref.task.id,start:from,end:to})
      }
      orderGate.add(ref.task.id,{start:from,end:to})
      item.left--
    }
    if (!blocks.length) return ask('没有能安排的 15 分钟空档或任务缺少剩余估时。可输入其他时段。')
    const append=available.some(({task})=>taskSlots(task).length&&blocks.some(b=>b.taskId===task.id))
    const changes = { date: tomorrow, windows, blocks, ...(append?{append:true as const}:{}) }
    const check = buildSchedulePlan(projects, changes,today)
    if (!check.ok) return ask(check.error)
    const scheduleScope = scoped.map(r => ({projectId:r.project.id, stageId:r.stage.id, taskId:r.task.id}))
    return { scheduleScope, question: '安排' + scope + (step.date ?? '明天') + ' ' + step.window + ' 的任务，按截止日和优先级填入空档，保留已有排程。', action: { type: 'schedule.plan', target: {}, changes } }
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

type ScheduleRef = Pick<AiScheduleBlock, 'projectId' | 'stageId' | 'taskId'>
export function scheduleShortfalls(projects: Project[], scope: ScheduleRef[], date: string, blocks: AiScheduleBlock[], today=date) {
  const key = (r: ScheduleRef) => JSON.stringify([r.projectId,r.stageId,r.taskId])
  const tasks = new Map(projectTaskRefs(taskSources({projects})).map(r =>
    [key({projectId:r.project.id,stageId:r.stage.id,taskId:r.task.id}), r.task]))
  const planned = new Map<string,number>()
  for (const b of blocks) planned.set(key(b), (planned.get(key(b)) ?? 0) + minutes(b.end.slice(11)) - minutes(b.start.slice(11)))
  const notes: string[] = []
  for (const ref of scope) {
    const task = tasks.get(key(ref))
    if (!task) { notes.push('任务已移除或不再可用。'); continue }
    const assigned = planned.get(key(ref)) ?? 0
    const left = (remainingMinutes(task,today)-assigned)/60
    const reason = !['todo','doing'].includes(task.status) ? '任务状态已变化'
      : taskSlots(task).length && left<=0 ? ''
      : task.startDate && task.startDate > date ? '尚未到开始日'
      : !task.estimatedHours ? '缺少估时'
      : !assigned && left <= 0 ? '没有剩余估时'
      : left > 1e-6 ? (assigned ? '部分排入' : '未排入') + '，还需 ' + formatHours(left) + 'h（' +
        (blocks.length >= 20 ? '已达 20 块上限' : '可用时段不足') + '）' : ''
    if (reason) notes.push(task.title + ' · ' + reason)
  }
  return notes
}

type ScheduleSuggestion = { action: AiActionProposal; revised?: boolean; scheduleScope?: ScheduleRef[] } | { error: string } | undefined

// Only exact, bounded requests bypass model inference. Always rebuild against live tasks.
export function scheduleSuggestion(projects: Project[], today: string, question: string,
  previous: unknown, queried: ScheduleRef[], preferences?: PlanningPreferences): ScheduleSuggestion {
  let text = question.replace(/[\s。！!]/g, '').replace(/：/g, ':')

  const prior = parseAiActionProposal(previous, { today })
  const pending = prior.ok && prior.value.type === 'schedule.plan' ? prior.value.changes : undefined
  const edit = pending && text.match(/^(?:请|帮我)?(?:把|将)?第([一二三四五六七八九]|[1-9]\d?)(?:个任务|个时间段|项|段|个)(?:改到|改成|改为|移到|挪到)/)
  if (edit && pending?.blocks) {
    const index = (Number(edit[1]) || '一二三四五六七八九'.indexOf(edit[1]) + 1) - 1
    const original = pending.blocks[index]
    if (!original) return { error: '原排程中没有这个时间块。' }
    const move = text.slice(edit[0].length).match(/^(上午|下午|晚上)?(\d{1,2})(?::([0-5]\d)|点(半)?)(?:(?:到|至|-|–|~)(\d{1,2})(?::([0-5]\d)|点(半)?))?(?:[，,]?(?:其他不变|其余不变))?$/)
    if (!move) return { error: '请指定一个时间块和新时间，例如第二项改到晚上7点。' }
    const asMinutes = (hour: string, minute: string, half: string) => {
      const h = Number(hour)
      if (h > 23 || (move[1] === '上午' && h >= 12) || (move[1] && !h)) return NaN
      const pm = move[1] === '下午' || move[1] === '晚上'
      return (h + (pm && h < 12 ? 12 : 0)) * 60 + (half ? 30 : Number(minute || 0))
    }
    const from = asMinutes(move[2], move[3], move[4])
    const to = move[5] ? asMinutes(move[5], move[6], move[7])
      : from + minutes(original.end.slice(11)) - minutes(original.start.slice(11))
    if (!(from < to && to < 1440)) return { error: '请指定同一天内有效的起止时间。' }
    text = edit[0] + clock(from) + '-' + clock(to)
  }
  const make = (date: string, blocks: AiScheduleBlock[], append?: true, revised = false): ScheduleSuggestion => {
    const windows = revised && pending?.windows ? pending.windows.filter(w =>
      blocks.some(b => w.start <= b.start.slice(11) && b.end.slice(11) <= w.end)) : []
    for (const block of blocks) {
      const start = block.start.slice(11), end = block.end.slice(11)
      if (!windows.some(w => w.start <= start && end <= w.end)) windows.push({start,end})
    }
    const changes = { date, windows, blocks, ...(revised && pending?.week ? {week:true as const}:{}), ...(append ? { append } : {}) }
    if (blocks.some(b => dailyBreaks(b.start.slice(0,10), preferences?.breaks).some(r => r.start < b.end && b.start < r.end))) return { error: '排程与固定休息时间冲突。' }
    const check = buildSchedulePlan(projects, changes,today)
    if (!check.ok) return { error: check.error }
    return { action: { type: 'schedule.plan', target: {}, changes }, revised }
  }
  if (pending?.date && pending.blocks && /^(?:请|帮我)?(?:上午不变[，,]?)?下午重新安排/.test(text)) {
    if (pending.week) return {error:"周计划请指定第几个时间块，或整体平移。"}
    const range = text.match(/下午重新安排(?:到|在)?([12]?\d:[0-5]\d)(?:到|至|-|–|~|～)([12]?\d:[0-5]\d)$/)
    if (!range) return {error:'请指定下午的可用时段，例如“上午不变，下午重新安排到14:00-17:00”。'}
    let cursor = Math.ceil(minutes(range[1].padStart(5,'0')) / 15) * 15
    const limit = minutes(range[2].padStart(5,'0'))
    if (cursor < 720 || limit > 1080 || cursor >= limit) return {error:'请选择 12:00 至 18:00 之间的有效时段。'}
    const date = pending.date
    const afternoon = (b: AiScheduleBlock) => b.start.slice(11) >= '12:00' && b.start.slice(11) < '18:00'
    if (!pending.blocks.some(afternoon)) return {error:'没有从下午开始的时间块。'}
    const occupied = [...pending.blocks.filter(b => !afternoon(b)), ...dailyBreaks(date, preferences?.breaks),
      ...projectTaskRefs(taskSources({projects})).flatMap(r => taskSlots(r.task))]
    const blocks: AiScheduleBlock[] = []
    for (const b of pending.blocks) {
      if (!afternoon(b)) { blocks.push(b); continue }
      const duration = minutes(b.end.slice(11)) - minutes(b.start.slice(11))
      while (cursor + duration <= limit) {
        const start = date+'T'+clock(cursor), end = date+'T'+clock(cursor+duration)
        if (!occupied.some(slot => slot.start < end && slot.end > start)) {
          blocks.push({...b,start,end})
          cursor = Math.ceil((cursor + duration) / 15) * 15
          break
        }
        cursor += 15
      }
    }
    if (blocks.length !== pending.blocks.length) return {error:'下午空档不足以按原顺序保留所有时间块，已保留原方案。'}
    return make(date,blocks,pending.append,true)
  }
  const shift = text.match(/^(?:请|帮我)?(?:上午不变[，,]?)?(?:把|将)?(全部|整体|所有|上午|下午|晚上)(?:的)?(?:任务|排程|时间块)?(?:都|整体)?(推迟|延后|后移|提前|前移|往后挪|往前挪)(半小时|一小时|\d{1,3}分钟|\d{1,2}小时)(?:[，,]?(?:其他不变|其余不变))?$/)
  if (shift && pending?.blocks && pending.date) {
    const [,period,direction,amount] = shift
    if (text.includes('上午不变') && period !== '下午' && period !== '晚上') return { error:'请指定需要移动的时段。' }
    const delta = (amount === '半小时' ? 30 : amount === '一小时' ? 60 : parseInt(amount) * (amount.endsWith('小时') ? 60 : 1))
      * (/提前|前移|往前/.test(direction) ? -1 : 1)
    if (!delta) return {error:'请输入大于零的移动时长。'}
    const blocks: AiScheduleBlock[] = []
    let moved = false
    for (const b of pending.blocks) {
      const from = minutes(b.start.slice(11)), to = minutes(b.end.slice(11))
      const part = from < 720 ? '上午' : from < 1080 ? '下午' : '晚上'
      if (/上午|下午|晚上/.test(period) && period !== part) { blocks.push(b); continue }
      if (from + delta < 0 || to + delta >= 1440) return {error:'移动后会跨日，已保留原排程。'}
      blocks.push({...b, start:b.start.slice(0,11)+clock(from+delta), end:b.start.slice(0,11)+clock(to+delta)})
      moved = true
    }
    if (!moved) return {error:'指定时段没有可移动的时间块。'}
    return make(pending.date,blocks,pending.append,true)
  }
  const ranges = scheduleRanges(text)
  if (!ranges.count) return
  const [start,end] = ranges.window.split('、')[0].split('-')
  if (edit && pending?.blocks && pending.date) {
    const index = (Number(edit[1]) || '一二三四五六七八九'.indexOf(edit[1]) + 1) - 1
    if (!pending.blocks[index]) return { error: '原排程中没有这个时间块。' }
    return make(pending.date, pending.blocks.map((b,i) => i === index ? { ...b, start: b.start.slice(0,11)+start, end: b.start.slice(0,11)+end } : b), pending.append, true)
  }
  const day = text.match(/今天|明天|后天|\d{4}-\d\d-\d\d/)?.[0]
  if (!day || !/安排|排程|排期|追加|再排|加排/.test(text)) return
  if (day.includes('-') && (dateToDayNumber(day) === null || day < today)) return { error: '请指定今天或之后的有效日期。' }
  const date = day.includes('-') ? day : dateFromDayNumber(dateToDayNumber(today)! + ['今天','明天','后天'].indexOf(day))
  const body = ranges.rest.replace(day,'').replace(/^(?:请|帮我|给我|请帮我)+/,'').replace(/[「」“”，,]/g,'')
  const follow = /^(?:按刚才的结果|按刚才的建议|按上面的结果|把这些任务|将这些任务|这些任务)(?:安排|排程|排期)(?:一下|任务|到)?$|^(?:安排|排程|排期)(?:这些任务|刚才的任务|上述任务)$/.test(body)
  const refs = projectTaskRefs(taskSources({ projects }))
  if (follow || /^(?:安排|排程|排期)(?:一下)?的?任务$/.test(body)) {
    const result = nextAction(projects, today, { goal: 'tomorrow', date, taskRefs: follow ? queried : undefined, window: ranges.window }, preferences)
    if ('choices' in result) return { error: result.title.replace('明天', date) }
    if (result.action) return { action: result.action, scheduleScope: result.scheduleScope }
    return
  }
  if (ranges.count !== 1) return
  const named = refs.filter(r => {
    const title = r.task.title
    return title && body.includes(title) && /^(?:把|将|为|给)?(?:任务)?(?:追加|再排|加排|再安排|安排|排期|排程)(?:到|在|时间段|一个时间段|任务)?$/.test(body.replace(title,''))
  })
  if (!named.length) return
  if (named.length !== 1) return { error: '存在同名任务，请指定项目和任务。' }
  const { project, stage, task } = named[0]
  const append = /追加|再排|加排|再安排/.test(body.replace(task.title,''))
  return make(date, [{ projectId: project.id, stageId: stage.id, taskId: task.id, start: date+'T'+start, end: date+'T'+end }], append ? true : undefined)
}
