import type { Project, Review } from '../types'
import { dateFromDayNumber, dateToDayNumber, localDateString } from '../date'
import { getStorage } from '../storage'

export const REVIEWS_KEY = 'planflow-v1-reviews'

export function sanitizeReviews(value: unknown): Review[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Review => Boolean(item) && typeof item === 'object'
    && typeof (item as Review).id === 'string' && typeof (item as Review).weekStart === 'string')
    .map(item => ({
      ...item,
      done: typeof item.done === 'string' ? item.done : '',
      unfinished: typeof item.unfinished === 'string' ? item.unfinished : '',
      reasons: typeof item.reasons === 'string' ? item.reasons : '',
      next: typeof item.next === 'string' ? item.next : '',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
    }))
}

export function reviewsKey(userId: string | null): string {
  return userId ? `${REVIEWS_KEY}:${userId}` : REVIEWS_KEY
}

export function loadStoredReviews(userId: string | null): Review[] {
  try {
    const raw = getStorage()?.getItem(reviewsKey(userId))
    return raw ? sanitizeReviews(JSON.parse(raw) as unknown) : []
  } catch {
    return []
  }
}

export function weekStartOf(date: string): string {
  const value = new Date(`${date}T00:00:00`)
  const day = (value.getDay() + 6) % 7
  value.setDate(value.getDate() - day)
  return localDateString(value)
}

export interface WeeklyReviewSummary {
  done: string
  unfinished: string
  next: string
}

function summaryLines(rows: { project: string; title: string; date?: string }[], empty: string, limit = 8): string {
  if (rows.length === 0) return empty
  const lines = rows.slice(0, limit).map(row => `- ${row.project} / ${row.title}${row.date ? `（${row.date}）` : ''}`)
  if (rows.length > limit) lines.push(`- …另有 ${rows.length - limit} 项`)
  return lines.join('\n')
}

/** Build a plain-text weekly review draft from current project data. */
export function weeklyReviewSummary(projects: Project[], today: string): WeeklyReviewSummary {
  const start = weekStartOf(today)
  const startDay = dateToDayNumber(start) ?? dateToDayNumber(today) ?? 0
  const end = dateFromDayNumber(startDay + 6) ?? today
  const nextStart = dateFromDayNumber(startDay + 7) ?? end
  const nextEnd = dateFromDayNumber(startDay + 13) ?? end
  const rows = projects.filter(project => !project.isSystem && !project.isTemplate).flatMap(project =>
    project.stages.flatMap(stage => stage.tasks.map(task => ({ project: project.title, title: task.title, task }))),
  )
  const done = rows.filter(row => row.task.status === 'done' && row.task.completedAt && row.task.completedAt >= start && row.task.completedAt <= end)
  const unfinished = rows.filter(row => {
    if (row.task.status === 'done' || !row.task.dueDate) return false
    return (row.task.dueDate >= start && row.task.dueDate <= end) || row.task.dueDate < today
  })
  const next = rows.filter(row => row.task.status !== 'done' && row.task.dueDate && row.task.dueDate >= nextStart && row.task.dueDate <= nextEnd)
  return {
    done: summaryLines(done.map(row => ({ project: row.project, title: row.title, date: row.task.completedAt })), '本周暂无完成记录。'),
    unfinished: summaryLines(unfinished.map(row => ({ project: row.project, title: row.title, date: row.task.dueDate })), '本周没有未完成或逾期任务。'),
    next: summaryLines(next.map(row => ({ project: row.project, title: row.title, date: row.task.dueDate })), '下周暂无已安排截止任务。'),
  }
}
