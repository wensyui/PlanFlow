import type { Project, Stage, Task } from '../types'
import { clearMetaTaskRefs, getPlanMeta, updatePlanMeta, upsertPlanMeta } from './meta'

export interface TaskHistoryRef {
  taskId: string
  taskTitle: string
  projectTitle: string
  stageTitle: string
}

/**
 * Record display labels on time/focus history before a task is removed, so
 * historical records remain readable after the task disappears.
 */
export function snapshotTaskHistory(next: Project[], refs: TaskHistoryRef[]): Project[] {
  if (refs.length === 0) return next
  const map = new Map(refs.map(ref => [ref.taskId, ref]))
  const meta = getPlanMeta(next)
  const touchedTimer = meta.timeEntries.some(entry => map.has(entry.taskId))
  const touchedFocus = meta.focusSessions.some(session => session.taskId && map.has(session.taskId))
  if (!touchedTimer && !touchedFocus) return next
  return updatePlanMeta(next, current => ({
    ...current,
    timeEntries: current.timeEntries.map(entry => {
      const ref = map.get(entry.taskId)
      return ref ? { ...entry, taskTitle: ref.taskTitle, projectTitle: ref.projectTitle, stageTitle: ref.stageTitle } : entry
    }),
    focusSessions: current.focusSessions.map(session => {
      const ref = session.taskId ? map.get(session.taskId) : undefined
      return ref ? { ...session, taskTitle: ref.taskTitle, projectTitle: ref.projectTitle, stageTitle: ref.stageTitle } : session
    }),
  }))
}

/** Drop active timer/pomodoro references and unlink focus sessions after deletion. */
export function pruneTaskMetaRefs(next: Project[], taskIds: Set<string>): Project[] {
  const meta = getPlanMeta(next)
  const cleared = clearMetaTaskRefs(meta, taskIds)
  return cleared === meta ? next : upsertPlanMeta(next, cleared)
}

export function createTaskInDocument(
  projects: Project[],
  projectId: string,
  stageId: string,
  task: Task,
): Project[] {
  return projects.map(project => project.id !== projectId
    ? project
    : {
        ...project,
        stages: project.stages.map(stage => stage.id !== stageId
          ? stage
          : { ...stage, tasks: [...stage.tasks, task] }),
      })
}

export function updateTaskInDocument(
  projects: Project[],
  projectId: string,
  stageId: string,
  taskId: string,
  updater: (task: Task) => Task,
): Project[] {
  return projects.map(project => project.id !== projectId
    ? project
    : {
        ...project,
        stages: project.stages.map(stage => stage.id !== stageId
          ? stage
          : { ...stage, tasks: stage.tasks.map(task => task.id === taskId ? updater(task) : task) }),
      })
}

export interface RemoveTaskResult {
  projects: Project[]
  task: Task | null
  project: Project | null
  stage: Stage | null
}

/**
 * Exact task-deletion semantics used by the task UI: remove the task, label
 * history, drop active timer/pomodoro and unlink focus sessions. There is no
 * task tombstone kind in the existing model, so none is created here.
 */
export function removeTaskFromDocument(
  projects: Project[],
  projectId: string,
  stageId: string,
  taskId: string,
): RemoveTaskResult {
  const project = projects.find(item => item.id === projectId) ?? null
  const stage = project?.stages.find(item => item.id === stageId) ?? null
  const task = stage?.tasks.find(item => item.id === taskId) ?? null
  if (!project || !stage || !task) return { projects, task: null, project, stage }
  const removed = projects.map(item => item.id !== projectId
    ? item
    : {
        ...item,
        stages: item.stages.map(current => current.id !== stageId
          ? current
          : { ...current, tasks: current.tasks.filter(entry => entry.id !== taskId) }),
      })
  const refs: TaskHistoryRef[] = [{
    taskId,
    taskTitle: task.title,
    projectTitle: project.title,
    stageTitle: stage.title,
  }]
  return {
    projects: pruneTaskMetaRefs(snapshotTaskHistory(removed, refs), new Set([taskId])),
    task,
    project,
    stage,
  }
}
