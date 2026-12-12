import type { Project, Status, Task } from '../types'
import { duplicateProject } from '../merge'
import { resetSubtaskCompletion } from './checklist'

/**
 * Turn a template into a clean project: fresh IDs at every level, no nested
 * completion state, no notes, no planned/actual time, and no manual hours.
 */
export function buildProjectFromTemplate(
  template: Project,
  makeId: () => string,
  overrides: Partial<Project> = {},
): Project {
  const copy = duplicateProject(template, makeId, '')
  copy.title = template.title.replace(/模板$/, '') || '新项目'
  copy.isTemplate = false
  copy.isDemo = false
  copy.pinned = false
  copy.status = 'active'
  copy.stages = copy.stages.map(stage => ({
    ...stage,
    tasks: stage.tasks.map(task => {
      const next: Task = {
        ...task,
        status: 'todo' as Status,
        subtasks: resetSubtaskCompletion(task.subtasks),
        notes: [],
      }
      delete next.completedAt
      delete next.plannedStart
      delete next.plannedEnd
      delete next.plannedSlots
      delete next.actualHours
      delete next.manualActualHours
      delete next.focusSeconds
      return next
    }),
  }))
  return { ...copy, ...overrides }
}
