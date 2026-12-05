import type { ActivePomodoro, FocusSession, Project } from '../types'
import { getPlanMeta, updatePlanMeta } from './meta'

const round = (value: number) => Math.round(value * 1000) / 1000

/**
 * Active focus seconds for the current pomodoro phase, excluding pauses.
 * `minutes` is the planned duration captured at phase start. While running,
 * `endsAt` defines the remaining time; while paused, `remainingSeconds` does.
 */
export function activeFocusSeconds(active: ActivePomodoro, now = Date.now()): number {
  const planned = Math.max(0, (active.minutes ?? 0) * 60)
  if (!planned) return 0
  const remaining = active.endsAt
    ? Math.max(0, Math.ceil((new Date(active.endsAt).getTime() - now) / 1000))
    : Math.max(0, active.remainingSeconds ?? planned)
  return Math.max(0, Math.min(planned, planned - remaining))
}

function withFocusCredit(projects: Project[], taskId: string, deltaSeconds: number): Project[] {
  if (!taskId || !Number.isFinite(deltaSeconds) || deltaSeconds === 0) return projects
  let found = false
  const next = projects.map(project => {
    const stages = project.stages.map(stage => {
      const tasks = stage.tasks.map(task => {
        if (task.id !== taskId) return task
        found = true
        const focusSeconds = Math.max(0, round((task.focusSeconds ?? 0) + deltaSeconds))
        const actualHours = Math.max(0, round((task.actualHours ?? 0) + deltaSeconds / 3600))
        return { ...task, focusSeconds, actualHours }
      })
      return tasks === stage.tasks ? stage : { ...stage, tasks }
    })
    return stages === project.stages ? project : { ...project, stages }
  })
  return found ? next : projects
}

/**
 * Append a focus session exactly once and credit its active focus seconds to the
 * linked task. The session id is the idempotency key; a repeated call is a no-op.
 */
export function applyFocusSession(projects: Project[], session: FocusSession): Project[] {
  const meta = getPlanMeta(projects)
  if (meta.focusSessions.some(item => item.id === session.id)) return projects
  let next = updatePlanMeta(projects, current => ({
    ...current,
    focusSessions: [session, ...current.focusSessions],
  }))
  const seconds = session.mode === 'focus' && session.taskId ? session.creditedSeconds ?? 0 : 0
  if (seconds > 0) next = withFocusCredit(next, session.taskId!, seconds)
  return next
}

/**
 * Remove a focus session and reverse only the seconds that were previously
 * credited. Removing an already-removed session is a no-op.
 */
export function removeFocusSession(projects: Project[], sessionId: string): Project[] {
  const meta = getPlanMeta(projects)
  const session = meta.focusSessions.find(item => item.id === sessionId)
  if (!session) return projects
  let next = projects
  if (session.mode === 'focus' && session.taskId && (session.creditedSeconds ?? 0) > 0) {
    next = withFocusCredit(next, session.taskId, -session.creditedSeconds!)
  }
  return updatePlanMeta(next, current => ({
    ...current,
    focusSessions: current.focusSessions.filter(item => item.id !== sessionId),
  }))
}
