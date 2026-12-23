import { rank, timing } from '../../importantDays'
import { inboxId } from '../../inbox'
import type { Priority, ProjectStatus, Status } from '../../../types'
import { dateToDayNumber, isDateString } from '../../../date'
import { allTasks, doneCount, taskSlots } from '../../plan'
import { isCheckinActive } from '../../checkin'
import { getPlanMeta } from '../../meta'
import { countOverdueMarks } from '../../overdue'
import { collectPushReminders } from '../../webPush'
import { comparePeriods, computePeriodMetrics } from '../../statsMetrics'
import {
  periodFor,
  previousPeriod,
  recentPeriods,
  type StatsPeriod,
  type StatsPeriodKind,
} from '../../statsPeriod'
import {
  AI_COMMAND_DEFAULT_LIMIT,
  AI_COMMAND_MAX_CALENDAR_DAYS,
  AI_COMMAND_MAX_IMPORTANT_DAYS,
  AI_COMMAND_MAX_ITEMS,
  AI_COMMAND_MAX_TREND,
  AiCommandLookupError,
  AiCommandValidationError,
  type AiCommandContext,
  type AiCommandDefinition,
  type AiCommandMetadata,
  type AiCommandParameterSchema,
  type AiCommandResult,
} from './types'
import {
  clipText,
  compareDailyPlanEntries,
  compareTaskViews,
  dailyPlanEntry,
  localDayBounds,
  projectDetailView,
  projectListView,
  projectTaskRefs,
  readProjects,
  taskSources,
  taskDate,
  taskView,
  taskIntervals,
  type DailyPlanEntry,
  type ProjectTaskRef,
  type TaskView,
} from './selectors'

const STATUS_VALUES = ['todo', 'doing', 'done', 'paused'] as const
const PRIORITY_VALUES = ['high', 'medium', 'low'] as const
const PROJECT_STATUS_VALUES = ['todo', 'active', 'paused', 'done', 'archived'] as const
const PERIOD_KINDS = ['week', 'month'] as const

type Params = Record<string, unknown>

interface Page<T> {
  items: T[]
  total: number
  truncated: boolean
}

function asObject(input: unknown): Params {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AiCommandValidationError('参数必须是对象')
  }
  return input as Params
}

function assertKeys(input: Params, allowed: readonly string[]): void {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new AiCommandValidationError(`不支持的参数：${clipText(key, 40)}`)
  }
}

function optionalString(input: Params, key: string, label: string, max: number): string | undefined {
  const value = input[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new AiCommandValidationError(`${label}格式无效`)
  const text = value.trim()
  if (!text) return undefined
  if (text.length > max) throw new AiCommandValidationError(`${label}过长`)
  return text
}

function requiredString(input: Params, key: string, label: string, max: number): string {
  const text = optionalString(input, key, label, max)
  if (!text) throw new AiCommandValidationError(`${label}不能为空`)
  return text
}

function optionalBoolean(input: Params, key: string, label: string): boolean | undefined {
  const value = input[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') throw new AiCommandValidationError(`${label}必须是布尔值`)
  return value
}

function optionalInteger(
  input: Params,
  key: string,
  label: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = input[key]
  if (value === undefined || value === null) return fallback
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new AiCommandValidationError(`${label}必须在 ${min}-${max} 之间`)
  }
  return number
}

function optionalDate(input: Params, key: string, label: string): string | undefined {
  const text = optionalString(input, key, label, 10)
  if (text === undefined) return undefined
  if (!isDateString(text)) throw new AiCommandValidationError(`${label}必须是 YYYY-MM-DD`)
  return text
}

function requiredDate(input: Params, key: string, label: string): string {
  const date = optionalDate(input, key, label)
  if (!date) throw new AiCommandValidationError(`${label}不能为空`)
  return date
}

function optionalEnum<T extends string>(
  input: Params,
  key: string,
  label: string,
  values: readonly T[],
): T | undefined {
  const text = optionalString(input, key, label, 40)
  if (text === undefined) return undefined
  if (!(values as readonly string[]).includes(text)) {
    throw new AiCommandValidationError(`${label}无效`)
  }
  return text as T
}

function paginate<T>(items: T[], limit: number): Page<T> {
  const page = items.slice(0, limit)
  return { items: page, total: items.length, truncated: items.length > page.length }
}

function defineCommand<P, R>(definition: {
  name: string
  description: string
  parameters: readonly AiCommandParameterSchema[]
  parse: (input: unknown) => P
  execute: (context: AiCommandContext, params: P) => R
}): AiCommandDefinition {
  return {
    name: definition.name,
    description: definition.description,
    permission: 'plan:read',
    parameters: definition.parameters,
    parse: definition.parse,
    execute: (context, params) => definition.execute(context, params as P),
  }
}

// ---------------------------------------------------------------------------
// query_tasks
// ---------------------------------------------------------------------------

const TASK_SCOPES = ['all','inbox','projects'] as const
interface TaskQueryParams {
  scope?: typeof TASK_SCOPES[number]
  projectId?: string
  stageId?: string
  status?: Status
  priority?: Priority
  dueFrom?: string
  dueTo?: string
  keyword?: string
  includeDone: boolean
  includeArchived: boolean
  limit: number
}

const TASK_QUERY_KEYS = ['scope',
  'projectId', 'stageId', 'status', 'priority', 'dueFrom', 'dueTo',
  'keyword', 'includeDone', 'includeArchived', 'limit',
] as const

const taskQueryParameters: readonly AiCommandParameterSchema[] = [
  { name:'scope', type:'enum', required:false, values:TASK_SCOPES, description:'all 全部（默认），inbox 仅临时任务，projects 仅项目任务' },
  { name: 'projectId', type: 'string', required: false, description: '限定项目 ID' },
  { name: 'stageId', type: 'string', required: false, description: '限定阶段 ID' },
  { name: 'status', type: 'enum', required: false, description: '任务状态', values: STATUS_VALUES },
  { name: 'priority', type: 'enum', required: false, description: '优先级', values: PRIORITY_VALUES },
  { name: 'dueFrom', type: 'date', required: false, description: '截止日期下限（含）' },
  { name: 'dueTo', type: 'date', required: false, description: '截止日期上限（含）' },
  { name: 'keyword', type: 'string', required: false, description: '标题或标签关键词' },
  { name: 'includeDone', type: 'boolean', required: false, description: '是否包含已完成任务，默认 true' },
  { name: 'includeArchived', type: 'boolean', required: false, description: '是否包含归档项目，默认 false' },
  { name: 'limit', type: 'integer', required: false, description: '返回条数', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseTaskQuery(input: unknown): TaskQueryParams {
  const record = asObject(input)
  assertKeys(record, TASK_QUERY_KEYS)
  const dueFrom = optionalDate(record, 'dueFrom', '截止日期下限')
  const dueTo = optionalDate(record, 'dueTo', '截止日期上限')
  if (dueFrom && dueTo && dueTo < dueFrom) {
    throw new AiCommandValidationError('截止日期上限必须不早于下限')
  }
  return {
    scope: optionalEnum(record, 'scope', '任务范围', TASK_SCOPES),
    projectId: optionalString(record, 'projectId', '项目 ID', 80),
    stageId: optionalString(record, 'stageId', '阶段 ID', 80),
    status: optionalEnum(record, 'status', '任务状态', STATUS_VALUES),
    priority: optionalEnum(record, 'priority', '优先级', PRIORITY_VALUES),
    dueFrom,
    dueTo,
    keyword: optionalString(record, 'keyword', '关键词', 100),
    includeDone: optionalBoolean(record, 'includeDone', 'includeDone') ?? true,
    includeArchived: optionalBoolean(record, 'includeArchived', 'includeArchived') ?? false,
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_DEFAULT_LIMIT, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runTaskQuery(context: AiCommandContext, params: TaskQueryParams): Page<TaskView> {
  let refs: ProjectTaskRef[] = projectTaskRefs(taskSources(context, params.includeArchived))
  const keyword = params.keyword?.toLowerCase()
  refs = refs.filter(({ project, stage, task }) => {
    if (params.scope === 'inbox' && project.id !== inboxId) return false
    if (params.scope === 'projects' && project.id === inboxId) return false
    if (params.projectId && project.id !== params.projectId) return false
    if (params.stageId && stage.id !== params.stageId) return false
    if (params.status && task.status !== params.status) return false
    if (!params.includeDone && task.status === 'done') return false
    if (params.priority && task.priority !== params.priority) return false
    const due = taskDate(task.dueDate)
    if (params.dueFrom) {
      if (!due || due < params.dueFrom) return false
    }
    if (params.dueTo) {
      if (!due || due > params.dueTo) return false
    }
    if (keyword) {
      const haystack = `${task.title} ${(task.tags ?? []).join(' ')}`.toLowerCase()
      if (!haystack.includes(keyword)) return false
    }
    return true
  })
  const views = refs.map(taskView).sort(compareTaskViews)
  return paginate(views, params.limit)
}

// ---------------------------------------------------------------------------
// query_projects
// ---------------------------------------------------------------------------

interface ProjectQueryParams {
  projectId?: string
  status?: ProjectStatus
  includeArchived: boolean
  limit: number
}

const PROJECT_QUERY_KEYS = ['projectId', 'status', 'includeArchived', 'limit'] as const

const projectQueryParameters: readonly AiCommandParameterSchema[] = [
  { name: 'projectId', type: 'string', required: false, description: '项目 ID；传入时返回项目详情' },
  { name: 'status', type: 'enum', required: false, description: '项目状态', values: PROJECT_STATUS_VALUES },
  { name: 'includeArchived', type: 'boolean', required: false, description: '是否包含归档项目，默认 false' },
  { name: 'limit', type: 'integer', required: false, description: '返回条数', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseProjectQuery(input: unknown): ProjectQueryParams {
  const record = asObject(input)
  assertKeys(record, PROJECT_QUERY_KEYS)
  return {
    projectId: optionalString(record, 'projectId', '项目 ID', 80),
    status: optionalEnum(record, 'status', '项目状态', PROJECT_STATUS_VALUES),
    includeArchived: optionalBoolean(record, 'includeArchived', 'includeArchived') ?? false,
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_DEFAULT_LIMIT, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runProjectQuery(context: AiCommandContext, params: ProjectQueryParams) {
  const projects = readProjects(context, params.includeArchived)
    .filter(project => !params.status || project.status === params.status)
  if (params.projectId) {
    const project = projects.find(item => item.id === params.projectId)
    if (!project) throw new AiCommandLookupError('项目不存在或不在当前可查询范围')
    return paginate([projectDetailView(project)], params.limit)
  }
  const views = projects.map(projectListView)
  return paginate(views, params.limit)
}

// ---------------------------------------------------------------------------
// query_calendar
// ---------------------------------------------------------------------------

interface CalendarQueryParams {
  dateFrom: string
  dateTo: string
  includeDone: boolean
  includeArchived: boolean
  limit: number
}

const CALENDAR_QUERY_KEYS = ['dateFrom', 'dateTo', 'includeDone', 'includeArchived', 'limit'] as const

const calendarQueryParameters: readonly AiCommandParameterSchema[] = [
  { name: 'dateFrom', type: 'date', required: true, description: '开始日期（含）' },
  { name: 'dateTo', type: 'date', required: true, description: '结束日期（含），范围不超过 62 天' },
  { name: 'includeDone', type: 'boolean', required: false, description: '是否包含已完成任务，默认 true' },
  { name: 'includeArchived', type: 'boolean', required: false, description: '是否包含归档项目，默认 false' },
  { name: 'limit', type: 'integer', required: false, description: '返回条数', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseCalendarQuery(input: unknown): CalendarQueryParams {
  const record = asObject(input)
  assertKeys(record, CALENDAR_QUERY_KEYS)
  const dateFrom = requiredDate(record, 'dateFrom', '开始日期')
  const dateTo = requiredDate(record, 'dateTo', '结束日期')
  const fromDay = dateToDayNumber(dateFrom) as number
  const toDay = dateToDayNumber(dateTo) as number
  if (toDay < fromDay) throw new AiCommandValidationError('结束日期必须不早于开始日期')
  if (toDay - fromDay + 1 > AI_COMMAND_MAX_CALENDAR_DAYS) {
    throw new AiCommandValidationError(`日期范围不能超过 ${AI_COMMAND_MAX_CALENDAR_DAYS} 天`)
  }
  return {
    dateFrom,
    dateTo,
    includeDone: optionalBoolean(record, 'includeDone', 'includeDone') ?? true,
    includeArchived: optionalBoolean(record, 'includeArchived', 'includeArchived') ?? false,
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_MAX_ITEMS, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runCalendarQuery(context: AiCommandContext, params: CalendarQueryParams) {
  const refs = projectTaskRefs(taskSources(context, params.includeArchived)).filter(({ task }) => {
    if (!params.includeDone && task.status === 'done') return false
    const due = taskDate(task.dueDate)
    return Boolean(due) && due >= params.dateFrom && due <= params.dateTo
  })
  const views = refs.map(taskView).sort(compareTaskViews)
  return { from: params.dateFrom, to: params.dateTo, ...paginate(views, params.limit) }
}

// ---------------------------------------------------------------------------
// query_daily_plan
// ---------------------------------------------------------------------------

interface DailyPlanQueryParams {
  date?: string
  includeUnscheduled: boolean
  limit: number
}

const DAILY_PLAN_KEYS = ['date', 'includeUnscheduled', 'limit'] as const

const dailyPlanParameters: readonly AiCommandParameterSchema[] = [
  { name: 'date', type: 'date', required: false, description: '本地日期，默认今天' },
  { name: 'includeUnscheduled', type: 'boolean', required: false, description: '是否包含未安排任务，默认 true' },
  { name: 'limit', type: 'integer', required: false, description: '已安排与未安排合计上限', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseDailyPlanQuery(input: unknown): DailyPlanQueryParams {
  const record = asObject(input)
  assertKeys(record, DAILY_PLAN_KEYS)
  return {
    date: optionalDate(record, 'date', '日期'),
    includeUnscheduled: optionalBoolean(record, 'includeUnscheduled', 'includeUnscheduled') ?? true,
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_MAX_ITEMS, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runDailyPlanQuery(context: AiCommandContext, params: DailyPlanQueryParams) {
  const date = params.date ?? context.today
  const bounds = localDayBounds(date)
  // Same scope and rules as SchedulePage: live projects, unfinished tasks only.
  const refs = projectTaskRefs(taskSources(context, false)).filter(({ task }) => task.status !== 'done')
  const scheduled: DailyPlanEntry[] = []
  const unscheduled: TaskView[] = []
  for (const ref of refs) {
    const intervals = taskIntervals(ref.task)
    const visible = intervals.filter(interval => interval.start < bounds.end && interval.end > bounds.start)
    if (visible.length > 0) {
      for (const interval of visible) {
        const entry = dailyPlanEntry(ref, interval)
        const slot = taskSlots(ref.task).find(item => new Date(item.start).getTime() === interval.start && new Date(item.end).getTime() === interval.end)
        if (slot) {
          entry.plannedStart = slot.start
          entry.plannedEnd = slot.end
        }
        scheduled.push(entry)
      }
    } else if (intervals.length === 0) {
      unscheduled.push(taskView(ref))
    }
  }
  scheduled.sort(compareDailyPlanEntries)
  unscheduled.sort(compareTaskViews)
  const scheduledTotal = scheduled.length
  const unscheduledTotal = params.includeUnscheduled ? unscheduled.length : 0
  const scheduledPage = scheduled.slice(0, params.limit)
  const remaining = Math.max(0, params.limit - scheduledPage.length)
  const unscheduledPage = params.includeUnscheduled ? unscheduled.slice(0, remaining) : []
  const returned = scheduledPage.length + unscheduledPage.length
  const total = scheduledTotal + unscheduledTotal
  return {
    date,
    scheduled: scheduledPage,
    unscheduled: unscheduledPage,
    scheduledTotal,
    unscheduledTotal,
    returned,
    total,
    truncated: total > returned,
  }
}

// ---------------------------------------------------------------------------
// query_stats
// ---------------------------------------------------------------------------

interface StatsQueryParams {
  kind: StatsPeriodKind
  anchor?: string
  compare: boolean
  trendCount: number
}

const STATS_QUERY_KEYS = ['kind', 'anchor', 'compare', 'trendCount'] as const

const statsQueryParameters: readonly AiCommandParameterSchema[] = [
  { name: 'kind', type: 'enum', required: false, description: '周期类型，默认 week', values: PERIOD_KINDS },
  { name: 'anchor', type: 'date', required: false, description: '周期内任意日期，默认今天' },
  { name: 'compare', type: 'boolean', required: false, description: '是否与上一周期对比，默认 true' },
  { name: 'trendCount', type: 'integer', required: false, description: '近期周期数量，默认 0', minimum: 0, maximum: AI_COMMAND_MAX_TREND },
]

function parseStatsQuery(input: unknown): StatsQueryParams {
  const record = asObject(input)
  assertKeys(record, STATS_QUERY_KEYS)
  return {
    kind: optionalEnum(record, 'kind', '周期类型', PERIOD_KINDS) ?? 'week',
    anchor: optionalDate(record, 'anchor', '锚点日期'),
    compare: optionalBoolean(record, 'compare', 'compare') ?? true,
    trendCount: optionalInteger(record, 'trendCount', 'trendCount', 0, 0, AI_COMMAND_MAX_TREND),
  }
}

function periodView(period: StatsPeriod) {
  return {
    kind: period.kind,
    start: period.start,
    endExclusive: period.endExclusive,
    label: period.label,
    days: period.days,
    isCurrent: period.isCurrent,
  }
}

function runStatsQuery(context: AiCommandContext, params: StatsQueryParams) {
  const today = context.today
  const anchor = params.anchor ?? today
  const period = periodFor(params.kind, anchor, today)
  const previous = previousPeriod(period, today)
  const meta = getPlanMeta([...context.projects])
  // Trend/history keeps archived project contributions, matching StatsPage.
  const trendProjects = taskSources(context, true)
  const metrics = computePeriodMetrics(trendProjects, meta.timeEntries, meta.focusSessions, period)
  const previousMetrics = computePeriodMetrics(trendProjects, meta.timeEntries, meta.focusSessions, previous)
  const comparison = params.compare ? comparePeriods(metrics, previousMetrics, period, previous) : null
  const trend = params.trendCount > 0
    ? recentPeriods(params.kind, anchor, params.trendCount, today).map(item => ({
        period: periodView(item),
        metrics: computePeriodMetrics(trendProjects, meta.timeEntries, meta.focusSessions, item),
      }))
    : []
  // Current progress and current overdue exclude archived projects, like StatsPage.
  const liveProjects = taskSources(context)
  const totalTasks = liveProjects.reduce((sum, project) => sum + allTasks(project).length, 0)
  const doneTasks = liveProjects.reduce((sum, project) => sum + doneCount(project), 0)
  const currentOverdue = projectTaskRefs(liveProjects)
    .filter(({ task }) => task.status !== 'done' && Boolean(task.dueDate) && task.dueDate < today)
    .length
  return {
    today,
    period: periodView(period),
    metrics,
    previous: params.compare ? { period: periodView(previous), metrics: previousMetrics } : null,
    comparison,
    trend,
    totals: {
      projects: liveProjects.filter(p => p.id !== inboxId).length,
      tasks: totalTasks,
      done: doneTasks,
      completionRatePct: totalTasks ? Math.round(doneTasks / totalTasks * 100) : 0,
    },
    overdue: {
      current: currentOverdue,
      cumulative: countOverdueMarks(meta.overdueMarks),
    },
  }
}

// ---------------------------------------------------------------------------
// query_reminders
// ---------------------------------------------------------------------------

interface ReminderQueryParams {
  today?: string
  importantWindowDays: number
  limit: number
}

const REMINDER_QUERY_KEYS = ['today', 'importantWindowDays', 'limit'] as const

const reminderQueryParameters: readonly AiCommandParameterSchema[] = [
  { name: 'today', type: 'date', required: false, description: '本地日期，默认今天' },
  { name: 'importantWindowDays', type: 'integer', required: false, description: '重要任务提前天数', minimum: 0, maximum: AI_COMMAND_MAX_IMPORTANT_DAYS },
  { name: 'limit', type: 'integer', required: false, description: '返回条数', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseReminderQuery(input: unknown): ReminderQueryParams {
  const record = asObject(input)
  assertKeys(record, REMINDER_QUERY_KEYS)
  return {
    today: optionalDate(record, 'today', '日期'),
    importantWindowDays: optionalInteger(record, 'importantWindowDays', 'importantWindowDays', 3, 0, AI_COMMAND_MAX_IMPORTANT_DAYS),
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_DEFAULT_LIMIT, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runReminderQuery(context: AiCommandContext, params: ReminderQueryParams) {
  const today = params.today ?? context.today
  const reminders = collectPushReminders([...context.projects], today, {
    importantWindowDays: params.importantWindowDays,
  }).filter(item => 'taskTitle' in item)
  const counts: { overdue: number; dueToday: number; important: number; dueSoon?: number } = { overdue: 0, dueToday: 0, important: 0 }
  const items = reminders.map(reminder => {
    if (reminder.kind === 'overdue') counts.overdue += 1
    else if (reminder.kind === 'due-today') counts.dueToday += 1
    else if (reminder.kind === 'due-soon') counts.dueSoon = (counts.dueSoon ?? 0) + 1
    else counts.important += 1
    return {
      kind: reminder.kind,
      taskId: clipText(reminder.taskId, 80),
      taskTitle: clipText(reminder.taskTitle),
      projectId: clipText(reminder.projectId, 80),
      projectTitle: clipText(reminder.projectTitle),
      stageId: clipText(reminder.stageId, 80),
      stageTitle: clipText(reminder.stageTitle),
      dueDate: taskDate(reminder.dueDate),
      priority: reminder.priority,
    }
  })
  const page = items.slice(0, params.limit)
  return {
    today,
    counts,
    items: page,
    total: items.length,
    truncated: items.length > page.length,
  }
}

// ---------------------------------------------------------------------------
// Important days expose only the date and display fields needed for a read-only answer.
function runDayQuery(context: AiCommandContext, params: {limit:number; keyword?:string; withinDays?:number}) {
  const days = (getPlanMeta([...context.projects]).importantDays ?? []).filter(d=>{
    if (d.archived || (params.keyword && !d.title.toLowerCase().includes(params.keyword.toLowerCase()))) return false
    if (params.withinDays === undefined) return true
    const {left} = timing(d,context.today)
    return left >= 0 && left < params.withinDays
  })
  const items = days.sort((a,b)=>rank(a,context.today)-rank(b,context.today)).slice(0,params.limit).map(d=>{
    const t = timing(d,context.today)
    return { title:clipText(d.title), date:d.date, repeat:d.repeat, occurrence:t.date, daysUntil:t.left, label:t.label }
  })
  return { today:context.today, items, total:days.length, truncated:items.length<days.length }
}

// query_checkin
// ---------------------------------------------------------------------------

interface CheckinQueryParams {
  date?: string
  includeInactive: boolean
  limit: number
}

const CHECKIN_QUERY_KEYS = ['date', 'includeInactive', 'limit'] as const
const AI_COMMAND_MAX_ACTION_TARGETS = 80

const checkinQueryParameters: readonly AiCommandParameterSchema[] = [
  { name: 'date', type: 'date', required: false, description: '本地日期，默认今天' },
  { name: 'includeInactive', type: 'boolean', required: false, description: '是否包含已结束的打卡任务，默认 false' },
  { name: 'limit', type: 'integer', required: false, description: '返回条数', minimum: 1, maximum: AI_COMMAND_MAX_ITEMS },
]

function parseCheckinQuery(input: unknown): CheckinQueryParams {
  const record = asObject(input)
  assertKeys(record, CHECKIN_QUERY_KEYS)
  return {
    date: optionalDate(record, 'date', '日期'),
    includeInactive: optionalBoolean(record, 'includeInactive', 'includeInactive') ?? false,
    limit: optionalInteger(record, 'limit', 'limit', AI_COMMAND_DEFAULT_LIMIT, 1, AI_COMMAND_MAX_ITEMS),
  }
}

function runCheckinQuery(context: AiCommandContext, params: CheckinQueryParams) {
  const date = params.date ?? context.today
  const meta = getPlanMeta([...context.projects])
  const tasks = meta.checkinTasks.map(task => {
    const records = meta.checkinRecords.filter(record => record.taskId === task.id)
    const latest = records.reduce<string>((last, record) => record.date > last ? record.date : last, '')
    return {
      checkinTaskId: clipText(task.id, 80),
      reminderEnabled: task.reminderEnabled ?? false,
      reminderTime: task.reminderTime ?? "09:00",
      title: clipText(task.title),
      startDate: taskDate(task.startDate),
      endDate: taskDate(task.endDate),
      active: isCheckinActive(task, date),
      totalRecords: records.length,
      checkedOnDate: records.some(record => record.date === date),
      latestDate: latest,
    }
  }).filter(task => params.includeInactive || task.active)
  const page = tasks.slice(0, params.limit)
  return {
    date,
    tasks: page,
    total: tasks.length,
    truncated: tasks.length > page.length,
  }
}

// ---------------------------------------------------------------------------
// query_action_targets
// ---------------------------------------------------------------------------

interface ActionTargetsParams {
  query?: string
  limit: number
}

const ACTION_TARGETS_KEYS = ['query', 'limit'] as const

const actionTargetsParameters: readonly AiCommandParameterSchema[] = [
  { name: 'query', type: 'string', required: false, description: '用户原始问题，用于优先返回相关任务' },
  { name: 'limit', type: 'integer', required: false, description: '任务目标数量上限', minimum: 1, maximum: AI_COMMAND_MAX_ACTION_TARGETS },
]

function parseActionTargets(input: unknown): ActionTargetsParams {
  const record = asObject(input)
  assertKeys(record, ACTION_TARGETS_KEYS)
  return {
    query: optionalString(record, 'query', '问题', 500),
    limit: optionalInteger(record, 'limit', 'limit', 60, 1, AI_COMMAND_MAX_ACTION_TARGETS),
  }
}

function runActionTargets(context: AiCommandContext, params: ActionTargetsParams) {
  const projects = readProjects(context, false)
  const text = (params.query ?? '').toLowerCase()
  const inbox = /临时任务|收集箱/.test(text) ? context.projects.filter(p=>p.id===inboxId&&p.isSystem) : []
  const refs = projectTaskRefs([...inbox,...projects])
  const focused: ProjectTaskRef[] = []
  const others: ProjectTaskRef[] = []
  for (const ref of refs) {
    const title = ref.task.title.toLowerCase()
    const haystack = `${ref.task.title} ${ref.project.title} ${ref.stage.title}`.toLowerCase()
    ;(!text || haystack.includes(text) || (title && text.includes(title)) ? focused : others).push(ref)
  }
  const ordered = [...focused, ...others]
  const checkinOnly = /打卡|签到|常驻/.test(text) && !/任务|阶段|排程/.test(text)
  const taskPage = checkinOnly ? [] : ordered.slice(0, params.limit)
  const meta = getPlanMeta([...context.projects])
  return {
    today: context.today,
    projects: projects.slice(0, 30).map(project => ({
      projectId: clipText(project.id, 80),
      title: clipText(project.title),
      status: project.status,
      priority: project.priority,
      startDate: taskDate(project.startDate),
      endDate: taskDate(project.endDate),
    })),
    stages: checkinOnly ? [] : projects.slice(0, 30).flatMap(project => project.stages.slice(0, 30).map(stage => ({
      stageId: clipText(stage.id, 80),
      title: clipText(stage.title),
      projectId: clipText(project.id, 80),
      projectTitle: clipText(project.title),
    }))),
    tasks: taskPage.map(ref => ({
      taskId: clipText(ref.task.id, 80),
      title: clipText(ref.task.title),
      projectId: clipText(ref.project.id, 80),
      projectTitle: clipText(ref.project.title),
      stageId: clipText(ref.stage.id, 80),
      stageTitle: clipText(ref.stage.title),
      status: ref.task.status,
      ...(inbox.length?{planned:taskSlots(ref.task).length>0,estimatedHours:ref.task.estimatedHours}:{}),
      priority: ref.task.priority,
      dueDate: taskDate(ref.task.dueDate),
    })),
    checkins: meta.checkinTasks.slice(0, 30).map(task => ({
      checkinTaskId: clipText(task.id, 80),
      reminderEnabled: task.reminderEnabled ?? false,
      reminderTime: task.reminderTime ?? "09:00",
      title: clipText(task.title),
      startDate: taskDate(task.startDate),
      endDate: taskDate(task.endDate),
    })),
    totalTasks: refs.length,
    truncated: refs.length > taskPage.length,
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const definitions = new Map<string, AiCommandDefinition>()

function register(definition: AiCommandDefinition): void {
  definitions.set(definition.name, definition)
}

register(defineCommand({
  name: 'query_tasks',
  description: '查询项目及临时任务，临时任务、收集箱请用 scope=inbox，不要把它们当关键词。',
  parameters: taskQueryParameters,
  parse: parseTaskQuery,
  execute: runTaskQuery,
}))

register(defineCommand({
  name: 'query_projects',
  description: '查询项目列表、项目详情、阶段与任务完成进度。',
  parameters: projectQueryParameters,
  parse: parseProjectQuery,
  execute: runProjectQuery,
}))

register(defineCommand({
  name: 'query_calendar',
  description: '查询指定本地日期范围内有截止日期的任务。',
  parameters: calendarQueryParameters,
  parse: parseCalendarQuery,
  execute: runCalendarQuery,
}))

register(defineCommand({
  name: 'query_daily_plan',
  description: '查询某一天的已安排时间块和未安排任务，规则与每日计划页一致。',
  parameters: dailyPlanParameters,
  parse: parseDailyPlanQuery,
  execute: runDailyPlanQuery,
}))

register(defineCommand({
  name: 'query_stats',
  description: '查询周期完成率、计划/实际工时、周期对比、趋势和逾期统计。',
  parameters: statsQueryParameters,
  parse: parseStatsQuery,
  execute: runStatsQuery,
}))

register(defineCommand({
  name: 'query_reminders',
  description: '查询逾期、今日到期和近期重要任务提醒。',
  parameters: reminderQueryParameters,
  parse: parseReminderQuery,
  execute: runReminderQuery,
}))

register(defineCommand({
  name: 'query_important_days',
  description: '查询未归档重要日、考试、生日、倒计时与下次纪念日期。重要日本身不占用时间。',
  parameters: [
    {name:'keyword', type:'string', required:false,description:'名称关键词'},
    {name:'withinDays', type:'integer', required:false,description:'含今天的未来天数，按下次发生日期筛选',minimum:1,maximum:366},
    {name:'limit', type:'integer', required:false, description:'返回条数', minimum:1, maximum:AI_COMMAND_MAX_ITEMS}],
  parse(input:unknown) {
    const record=asObject(input)
    assertKeys(record,['limit','keyword','withinDays'])
    return {keyword:optionalString(record,'keyword','名称',100),
      withinDays:record.withinDays===undefined ? undefined : optionalInteger(record,'withinDays','天数',30,1,366),
      limit:optionalInteger(record,'limit','limit',AI_COMMAND_DEFAULT_LIMIT,1,AI_COMMAND_MAX_ITEMS)}
  },
  execute: runDayQuery,
}))

register(defineCommand({
  name: 'query_checkin',
  description: '查询常驻打卡任务及其记录概况，不会把打卡转换为普通任务。',
  parameters: checkinQueryParameters,
  parse: parseCheckinQuery,
  execute: runCheckinQuery,
}))

register(defineCommand({
  name: 'query_action_targets',
  description: '查询项目、阶段、任务和常驻打卡的 ID/标题/关键字段，用于解析写操作目标。',
  parameters: actionTargetsParameters,
  parse: parseActionTargets,
  execute: runActionTargets,
}))

export function listCommands(): AiCommandMetadata[] {
  return [...definitions.values()].map(definition => ({
    name: definition.name,
    description: definition.description,
    permission: definition.permission,
    parameters: definition.parameters.map(parameter => ({ ...parameter })),
  }))
}

/**
 * The single execution boundary: whitelist lookup → permission check →
 * parameter validation → command execution. Unknown names never reach a
 * command implementation, and command errors are returned as data.
 */
export function executeCommand(
  name: unknown,
  input: unknown,
  context: AiCommandContext,
): AiCommandResult {
  const requested = typeof name === 'string' ? name : null
  const definition = requested ? definitions.get(requested) : undefined
  if (!definition) {
    return {
      ok: false,
      command: requested ? clipText(requested, 80) : null,
      error: { code: 'unknown_command', message: '未知命令' },
    }
  }
  if (!context || !context.permissions || !context.permissions.has(definition.permission)) {
    return {
      ok: false,
      command: definition.name,
      error: { code: 'permission_denied', message: '没有执行该命令的权限' },
    }
  }
  let params: unknown
  try {
    params = definition.parse(input ?? {})
  } catch (error) {
    return {
      ok: false,
      command: definition.name,
      error: {
        code: 'invalid_params',
        message: error instanceof AiCommandValidationError ? error.message : '参数校验失败',
      },
    }
  }
  try {
    return { ok: true, command: definition.name, data: definition.execute(context, params) }
  } catch (error) {
    if (error instanceof AiCommandLookupError) {
      return {
        ok: false,
        command: definition.name,
        error: { code: 'not_found', message: error.message },
      }
    }
    return {
      ok: false,
      command: definition.name,
      error: { code: 'internal_error', message: '命令执行失败' },
    }
  }
}
