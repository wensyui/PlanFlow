import type { PlanMeta, Project, Review } from '../types'
import { PLAN_META_PROJECT_ID } from '../types'

export function defaultPlanMeta(): PlanMeta {
  return {
    schemaVersion: 1,
    reviews: [],
    timeEntries: [],
    focusSessions: [],
    activeTimer: null,
    activePomodoro: null,
    pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 },
    checkinTasks: [],
    checkinRecords: [],
    tombstones: [],
    hourlySummaries: [],
    checkinSummaries: [],
    overdueMarks: [],
  }
}

export function getPlanMeta(projects: Project[]): PlanMeta {
  const record = projects.find(project => project.id === PLAN_META_PROJECT_ID)
  return record?.planflowMeta ?? defaultPlanMeta()
}

export function hasPlanMeta(projects: Project[]): boolean {
  return projects.some(project => project.id === PLAN_META_PROJECT_ID)
}

function metaProject(meta: PlanMeta): Project {
  return {
    id: PLAN_META_PROJECT_ID,
    title: 'PlanFlow 计划数据',
    description: '周复盘、计时与专注记录（系统保留）',
    category: '系统',
    color: '#6d75df',
    priority: 'low',
    status: 'archived',
    startDate: '',
    endDate: '',
    stages: [],
    isSystem: true,
    isTemplate: false,
    isDemo: false,
    planflowMeta: meta,
  }
}

export function upsertPlanMeta(projects: Project[], meta: PlanMeta): Project[] {
  const index = projects.findIndex(project => project.id === PLAN_META_PROJECT_ID)
  if (index < 0) return [...projects, metaProject(meta)]
  const next = [...projects]
  next[index] = { ...next[index], isSystem: true, isTemplate: false, isDemo: false, stages: [], planflowMeta: meta }
  return next
}

export function updatePlanMeta(projects: Project[], updater: (meta: PlanMeta) => PlanMeta): Project[] {
  return upsertPlanMeta(projects, updater(getPlanMeta(projects)))
}

export function mergeReviewsInto(projects: Project[], incoming: Review[]): Project[] {
  if (incoming.length === 0) return projects
  const meta = getPlanMeta(projects)
  const byId = new Map(meta.reviews.map(review => [review.id, review]))
  for (const review of incoming) {
    if (!byId.has(review.id)) byId.set(review.id, review)
  }
  const reviews = [...byId.values()].sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.createdAt.localeCompare(a.createdAt))
  return upsertPlanMeta(projects, { ...meta, reviews })
}

export function migrateLegacyReviews(projects: Project[], legacy: Review[]): Project[] {
  if (legacy.length === 0) return projects
  const meta = getPlanMeta(projects)
  if (meta.legacyReviewsMigrated) return projects
  const merged = mergeReviewsInto(projects, legacy)
  return upsertPlanMeta(merged, { ...getPlanMeta(merged), legacyReviewsMigrated: true })
}


/**
 * Drop active timer/pomodoro references after their task is deleted.
 * Completed time entries stay as history and are explicitly labelled by the UI.
 */
export function clearMetaTaskRefs(meta: PlanMeta, taskIds: Set<string>): PlanMeta {
  if (taskIds.size === 0) return meta
  const activeTimer = meta.activeTimer && taskIds.has(meta.activeTimer.taskId) ? null : meta.activeTimer
  const activePomodoro = meta.activePomodoro?.taskId && taskIds.has(meta.activePomodoro.taskId) ? null : meta.activePomodoro
  let focusChanged = false
  const focusSessions = meta.focusSessions.map(session => {
    if (!session.taskId || !taskIds.has(session.taskId)) return session
    focusChanged = true
    return { ...session, taskId: undefined, projectId: undefined, stageId: undefined }
  })
  if (activeTimer === meta.activeTimer && activePomodoro === meta.activePomodoro && !focusChanged) return meta
  return { ...meta, activeTimer, activePomodoro, focusSessions }
}


export function elapsedTimerSeconds(active: { accumulatedSeconds: number; runningSince: string | null }, now = Date.now()): number {
  const running = active.runningSince ? Math.max(0, (now - new Date(active.runningSince).getTime()) / 1000) : 0
  return Math.floor(Math.max(0, active.accumulatedSeconds) + running)
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

export function findTaskRef(projects: Project[], taskId: string) {
  for (const project of projects) {
    for (const stage of project.stages) {
      const task = stage.tasks.find(item => item.id === taskId)
      if (task) return { project, stage, task }
    }
  }
  return null
}
