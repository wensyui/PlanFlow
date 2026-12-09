import type { Project } from '../../types'
import { dateFromDayNumber, dateToDayNumber, isDateString, localDateString } from '../../date'
import { periodFor, shiftAnchor } from '../statsPeriod'
import { createCommandContext, executeCommand } from './commands'
import {
  AI_CHAT_CLIENT_CONTEXT_MAX_BYTES,
  AI_CHAT_CONTEXT_VERSION,
  utf8ByteLength,
  type AiChatContextBlock,
  type AiChatContextPayload,
  type AiChatContextSource,
} from './chatContextProtocol'

interface SelectionRule {
  command: AiChatContextSource
  priority: number
  strong: readonly string[]
  weak: readonly string[]
  combinations: readonly (readonly string[])[]
}

/**
 * Deterministic intent scoring, not a model call. A command is selected only
 * when a strong phrase or a token combination reaches the threshold, which
 * keeps vague questions from dumping unrelated data into the context.
 */
const RULES: readonly SelectionRule[] = [
  {
    command: 'query_daily_plan',
    priority: 1,
    strong: ['每日计划', '今天的安排', '明天的安排', '日程安排', '时间表', '怎么安排', '如何安排'],
    weak: ['今天', '今日', '明天', '后天', '昨天', '安排', '日程', '计划', '时间'],
    combinations: [['今天', '安排'], ['明天', '安排'], ['今日', '计划'], ['今天', '计划']],
  },
  {
    command: 'query_reminders',
    priority: 2,
    strong: ['提醒我', '有什么提醒', '到期提醒', '逾期任务', '逾期了', '哪些逾期', '逾期有哪些', '紧急任务', '重要任务', '快到期'],
    weak: ['提醒', '到期', '逾期', '紧急', '重要', 'ddl', 'deadline', '催'],
    combinations: [['逾期', '任务'], ['到期', '任务'], ['今天', '截止']],
  },
  {
    command: 'query_tasks',
    priority: 3,
    strong: ['任务列表', '待办任务', '任务状态', '未完成任务', '完成了哪些', '高优先级', '待办事项'],
    weak: ['任务', '待办', 'todo', '状态', '优先级', '标签', '进行中', '待开始', '已完成', '未完成'],
    combinations: [['任务', '今天'], ['任务', '逾期'], ['任务', '项目'], ['任务', '本周'], ['完成', '任务']],
  },
  {
    command: 'query_calendar',
    priority: 4,
    strong: ['日历', '截止日期', '排期', '本周安排', '下周安排', '这周安排'],
    weak: ['本周', '这周', '下周', '上周', '日期', '周', '月', '截止'],
    combinations: [['截止', '日期'], ['本周', '日历'], ['下周', '日历']],
  },
  {
    command: 'query_projects',
    priority: 5,
    strong: ['项目进度', '我的项目', '项目列表', '项目详情', '阶段进度', '有哪些项目'],
    weak: ['项目', '阶段', '进度', '里程碑'],
    combinations: [['项目', '进度'], ['项目', '阶段'], ['项目', '任务']],
  },
  {
    command: 'query_stats',
    priority: 6,
    strong: ['统计', '完成率', '耗时', '趋势', '复盘', '效率', '数据分析', '完成情况'],
    weak: ['数据', '分析', '对比', '周期', '月', '周', '完成'],
    combinations: [['本周', '完成'], ['本月', '完成'], ['完成', '率']],
  },
]

const MAX_SELECTED_COMMANDS = 3
const MIN_SELECTION_SCORE = 3

function normalizeQuestion(question: unknown): string {
  return typeof question === 'string' ? question.trim().toLowerCase() : ''
}

function scoreRule(text: string, rule: SelectionRule): number {
  let score = 0
  for (const phrase of rule.strong) if (text.includes(phrase)) score += 3
  let weakMatches = 0
  for (const token of rule.weak) if (text.includes(token)) weakMatches += 1
  score += Math.min(2, weakMatches)
  for (const combination of rule.combinations) {
    if (combination.every(token => text.includes(token))) score += 2
  }
  return score
}

/** Returns at most three command names, best-scoring first. */
export function selectContextCommands(question: unknown): AiChatContextSource[] {
  const text = normalizeQuestion(question)
  if (!text) return []
  return RULES
    .map(rule => ({ rule, score: scoreRule(text, rule) }))
    .filter(item => item.score >= MIN_SELECTION_SCORE)
    .sort((a, b) => b.score - a.score || a.rule.priority - b.rule.priority)
    .slice(0, MAX_SELECTED_COMMANDS)
    .map(item => item.rule.command)
}

function relativeDate(text: string, today: string): string {
  const todayNumber = dateToDayNumber(today)
  if (todayNumber === null) return today
  if (text.includes('后天')) return dateFromDayNumber(todayNumber + 2)
  if (text.includes('明天')) return dateFromDayNumber(todayNumber + 1)
  if (text.includes('昨天')) return dateFromDayNumber(todayNumber - 1)
  return today
}

function calendarRange(text: string, today: string): { dateFrom: string; dateTo: string } {
  let delta = 0
  if (text.includes('下周')) delta = 1
  else if (text.includes('上周')) delta = -1
  const period = periodFor('week', shiftAnchor('week', today, delta), today)
  const endDay = dateToDayNumber(period.endExclusive)
  return {
    dateFrom: period.start,
    dateTo: endDay === null ? period.start : dateFromDayNumber(endDay - 1),
  }
}

function commandParams(
  source: AiChatContextSource,
  text: string,
  today: string,
): Record<string, unknown> {
  switch (source) {
    case 'query_daily_plan':
      return { date: relativeDate(text, today), includeUnscheduled: true, limit: 15 }
    case 'query_reminders':
      return { today, importantWindowDays: 3, limit: 10 }
    case 'query_tasks': {
      const params: Record<string, unknown> = {
        includeDone: /(已完成|完成了|完成情况|done)/.test(text),
        limit: 10,
      }
      if (text.includes('进行中')) params.status = 'doing'
      if (text.includes('高优先级')) params.priority = 'high'
      return params
    }
    case 'query_calendar': {
      const range = calendarRange(text, today)
      return {
        ...range,
        includeDone: /(已完成|完成了|done)/.test(text),
        limit: 50,
      }
    }
    case 'query_projects':
      return { limit: 5 }
    case 'query_stats':
      return {
        kind: /(本月|上月|月度|这个月|上个月)/.test(text) ? 'month' : 'week',
        anchor: today,
        compare: true,
        trendCount: 2,
      }
    default:
      return {}
  }
}

export interface BuildChatContextOptions {
  today?: string
  now?: string
  /** Test hook; clamped to the client budget. */
  maxBytes?: number
}

export interface BuiltChatContext {
  context: AiChatContextPayload | null
  commands: AiChatContextSource[]
  truncated: boolean
  bytes: number
}

/**
 * Builds a read-only, client-side snapshot for the Chat Gateway.
 *
 * The document passed here must already belong to the signed-in user. The
 * result is explicitly untrusted from the server's point of view: it is a
 * snapshot that may be stale, incomplete or fabricated by the client.
 */
export function buildChatContext(
  projects: readonly Project[],
  question: unknown,
  options: BuildChatContextOptions = {},
): BuiltChatContext {
  const text = normalizeQuestion(question)
  const today = options.today && isDateString(options.today) ? options.today : localDateString()
  const generatedAt = options.now && !Number.isNaN(Date.parse(options.now))
    ? options.now
    : new Date().toISOString()
  const selected = selectContextCommands(text)
  if (selected.length === 0) {
    return { context: null, commands: [], truncated: false, bytes: 0 }
  }

  const maxBytes = Math.max(1, Math.min(
    AI_CHAT_CLIENT_CONTEXT_MAX_BYTES,
    Number.isFinite(options.maxBytes) ? Math.trunc(options.maxBytes as number) : AI_CHAT_CLIENT_CONTEXT_MAX_BYTES,
  ))
  const commandContext = createCommandContext(projects, {
    today,
    permissions: ['plan:read'],
  })
  const commands: AiChatContextBlock[] = []
  let truncated = false
  for (const source of selected) {
    const result = executeCommand(source, commandParams(source, text, today), commandContext)
    if (!result.ok) {
      truncated = true
      continue
    }
    const block: AiChatContextBlock = { source, data: result.data }
    const candidate = JSON.stringify({
      version: AI_CHAT_CONTEXT_VERSION,
      generatedAt,
      truncated: false,
      commands: [...commands, block],
    })
    if (utf8ByteLength(candidate) > maxBytes) {
      truncated = true
      continue
    }
    commands.push(block)
  }
  if (commands.length === 0) {
    return { context: null, commands: [], truncated, bytes: 0 }
  }
  const payload: AiChatContextPayload = {
    version: AI_CHAT_CONTEXT_VERSION,
    generatedAt,
    truncated,
    commands,
  }
  return {
    context: payload,
    commands: commands.map(block => block.source),
    truncated,
    bytes: utf8ByteLength(JSON.stringify(payload)),
  }
}
