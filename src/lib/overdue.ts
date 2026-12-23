import { inboxId } from './inbox'
import type { OverdueMark, Project } from '../types'
import { cloneDemo } from '../data'
import { isDateString, localDateString } from '../date'
import { defaultPlanMeta, getPlanMeta, upsertPlanMeta } from './meta'
import { valuesEqual } from '../stableJson'

export function mergeOverdueMarks(...lists: Array<OverdueMark[] | null | undefined>): OverdueMark[] {
  const byTask = new Map<string, OverdueMark>()
  for (const list of lists) {
    for (const mark of Array.isArray(list) ? list : []) {
      if (!mark?.taskId) continue
      const previous = byTask.get(mark.taskId)
      if (!previous || mark.firstOverdueAt < previous.firstOverdueAt) {
        byTask.set(mark.taskId, mark)
      }
    }
  }
  return [...byTask.values()].sort(
    (a, b) => a.firstOverdueAt.localeCompare(b.firstOverdueAt) || a.taskId.localeCompare(b.taskId),
  )
}

export function countOverdueMarks(marks: OverdueMark[] | null | undefined): number {
  return new Set((Array.isArray(marks) ? marks : []).map(mark => mark.taskId).filter(Boolean)).size
}

/**
 * True when the document is the untouched sample data plus auto-recorded
 * overdue marks. Such a document must still count as pristine demo data so it
 * never becomes a cloud conflict source on first login.
 */
export function isDemoOnlyOverdueHistory(projects: Project[]): boolean {
  const list = Array.isArray(projects) ? projects : []
  if (list.some(project => project?.isTemplate)) return false
  const userProjects = list.filter(project => project && (!project.isSystem || project.id===inboxId) && !project.isTemplate)
  if (userProjects.length === 0 || userProjects.some(project => !project.isDemo)) return false
  if (!valuesEqual(userProjects, cloneDemo())) return false
  const meta = getPlanMeta(projects)
  return valuesEqual({ ...meta, overdueMarks: [] }, defaultPlanMeta())
}

/**
 * Record the first observed overdue state for every currently overdue task.
 * Archived projects remain in scope; system and template projects are excluded.
 * Existing marks are never removed here.
 */
export function recordOverdueTasks(
  projects: Project[],
  today = localDateString(),
  now = new Date().toISOString(),
): Project[] {
  const safeToday = isDateString(today) ? today : localDateString()
  const safeNow = typeof now === 'string' && !Number.isNaN(new Date(now).getTime())
    ? now
    : new Date().toISOString()
  const meta = getPlanMeta(projects)
  const known = new Set((meta.overdueMarks ?? []).map(mark => mark.taskId))
  const additions: OverdueMark[] = []

  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project || (project.isSystem && project.id !== inboxId) || project.isTemplate) continue
    for (const stage of Array.isArray(project.stages) ? project.stages : []) {
      if (!stage) continue
      for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
        if (!task || !task.id || known.has(task.id) || task.status === 'done') continue
        const dueDate = typeof task.dueDate === 'string' ? task.dueDate.slice(0, 10) : ''
        if (!isDateString(dueDate) || dueDate >= safeToday) continue
        known.add(task.id)
        additions.push({
          taskId: task.id,
          firstOverdueAt: safeNow,
          firstOverdueDate: safeToday,
          projectId: project.id,
          stageId: stage.id,
          taskTitle: task.title,
          projectTitle: project.title,
          stageTitle: stage.title,
        })
      }
    }
  }

  if (additions.length === 0) return projects
  return upsertPlanMeta(projects, {
    ...meta,
    overdueMarks: mergeOverdueMarks(meta.overdueMarks, additions),
  })
}

/** Merge marks from imported data with the current document's marks. */
export function mergeImportedOverdueMarks(currentProjects: Project[], importedProjects: Project[]): Project[] {
  const currentMarks = getPlanMeta(currentProjects).overdueMarks ?? []
  const importedMeta = getPlanMeta(importedProjects)
  return upsertPlanMeta(importedProjects, {
    ...importedMeta,
    overdueMarks: mergeOverdueMarks(currentMarks, importedMeta.overdueMarks),
  })
}

/** Keep append-only overdue history when restoring an older full copy. */
export function mergeRestoredOverdueMarks(currentProjects: Project[], restoredProjects: Project[]): Project[] {
  const currentMarks = getPlanMeta(currentProjects).overdueMarks ?? []
  const restoredMeta = getPlanMeta(restoredProjects)
  return upsertPlanMeta(restoredProjects, {
    ...restoredMeta,
    overdueMarks: mergeOverdueMarks(currentMarks, restoredMeta.overdueMarks),
  })
}

/** Replace projects with demo data while retaining the system/meta project and marks. */
export function resetDemoKeepingHistory(currentProjects: Project[], demoProjects: Project[]): Project[] {
  const meta = getPlanMeta(currentProjects)
  return upsertPlanMeta(
    [...demoProjects, ...currentProjects.filter(project => project.isSystem || project.isTemplate)],
    meta,
  )
}
