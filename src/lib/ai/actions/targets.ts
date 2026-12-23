import { inboxId, inboxStage } from '../../inbox'
import type { CheckinTask, PlanMeta, Project, Stage, Task } from '../../../types'
import { getPlanMeta } from '../../meta'
import type { AiActionProposal, AiActionTarget } from './protocol'

export interface ResolvedActionTarget {
  projectId?: string
  stageId?: string
  taskId?: string
  dayId?: string
  checkinTaskId?: string
}

export interface ResolvedAction {
  action: AiActionProposal
  target: ResolvedActionTarget
  labels: {
    projectTitle?: string
    stageTitle?: string
    taskTitle?: string
    checkinTaskTitle?: string
  }
}

export type ResolveActionResult =
  | { ok: true; value: ResolvedAction }
  | { ok: false; error: string }

export interface ResolveActionOptions {
  activeProjectId?: string
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function sameTitle(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()
}

function liveProjects(projects: readonly Project[]): Project[] {
  return projects.filter(project => Boolean(project) && !project.isSystem && !project.isTemplate)
}

function findProject(projects: readonly Project[], target: AiActionTarget): Project | null {
  if (target.projectId) {
    return projects.find(project => project.id === target.projectId) ?? null
  }
  const title = clean(target.projectTitle)
  if (!title) return null
  const matches = projects.filter(project => sameTitle(project.title, title))
  return matches.length === 1 ? matches[0] : null
}

function findStage(project: Project, target: AiActionTarget): Stage | null {
  if (target.stageId) return project.stages.find(stage => stage.id === target.stageId) ?? null
  const title = clean(target.stageTitle)
  if (!title) return null
  const matches = project.stages.filter(stage => sameTitle(stage.title, title))
  return matches.length === 1 ? matches[0] : null
}

function findTask(projects: readonly Project[], target: AiActionTarget): { project: Project; stage: Stage; task: Task } | null {
  const matches: { project: Project; stage: Stage; task: Task }[] = []
  for (const project of projects) {
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        if (target.taskId) {
          if (task.id === target.taskId) matches.push({ project, stage, task })
        } else if (target.taskTitle && sameTitle(task.title, target.taskTitle)) {
          matches.push({ project, stage, task })
        }
      }
    }
  }
  if (matches.length !== 1) return null
  return matches[0]
}

function findCheckinTask(meta: PlanMeta, target: AiActionTarget): CheckinTask | null {
  if (target.checkinTaskId) {
    return meta.checkinTasks.find(task => task.id === target.checkinTaskId) ?? null
  }
  const title = clean(target.checkinTaskTitle)
  if (!title) return null
  const matches = meta.checkinTasks.filter(task => sameTitle(task.title, title))
  return matches.length === 1 ? matches[0] : null
}

/**
 * Resolves model-provided names/IDs against the current user document. It
 * never guesses between duplicate titles: an ambiguous target becomes a
 * visible failure instead of a wrong write.
 */
export function resolveAiAction(
  projects: readonly Project[],
  action: AiActionProposal,
  options: ResolveActionOptions = {},
): ResolveActionResult {
  const workProjects = liveProjects(projects)
  const target = action.target

  if (action.type.startsWith('important_day.')) {
    if (action.type==='important_day.create') return {ok:true,value:{action,target:{},labels:{}}}
    const matches=(getPlanMeta([...projects]).importantDays??[]).filter(d=>!d.archived&&d.title===target.dayTitle)
    if (matches.length!==1) return {ok:false,error:matches.length?'有重名重要日，请先在重要日页面区分名称':'找不到该重要日'}
    return {ok:true,value:{action,target:{dayId:matches[0].id},labels:{}}}
  }
  if (action.type === 'checkin_task.create') {
    return { ok: true, value: { action, target: {}, labels: {} } }
  }
  if (action.type === 'checkin_task.update' || action.type === 'checkin_task.delete') {
    const task = findCheckinTask(getPlanMeta([...projects]), target)
    if (!task) {
      return { ok: false, error: target.checkinTaskId
        ? '常驻打卡不存在或已被删除'
        : `未找到唯一的常驻打卡「${clean(target.checkinTaskTitle) || '未命名'}」` }
    }
    return {
      ok: true,
      value: { action, target: { checkinTaskId: task.id }, labels: { checkinTaskTitle: task.title } },
    }
  }

  if (action.type === 'project.create') {
    return { ok: true, value: { action, target: {}, labels: {} } }
  }
  if (action.type === 'project.update') {
    let project = findProject(workProjects, target)
    if (!project) {
      const title = clean(target.projectTitle)
      const matches = workProjects.filter(item => sameTitle(item.title, title))
      if (matches.length > 1) return { ok: false, error: `找到多个项目「${title}」，请指定项目 ID` }
      return { ok: false, error: target.projectId ? '项目不存在或已被删除' : '未找到指定项目' }
    }
    if (project.isSystem || project.isTemplate) return { ok: false, error: '系统项目或模板不可修改' }
    return { ok: true, value: { action, target: { projectId: project.id }, labels: { projectTitle: project.title } } }
  }

  if (action.type === 'task.create') {
    if(target.projectId===inboxId&&target.stageId===inboxStage){
      return {ok:true,value:{action,target:{projectId:inboxId,stageId:inboxStage},labels:{projectTitle:'临时任务',stageTitle:'收集箱'}}}
    }
    let project: Project | null = null
    if (target.projectId || target.projectTitle) {
      project = findProject(workProjects, target)
      if (!project) {
        const title = clean(target.projectTitle)
        const matches = workProjects.filter(item => sameTitle(item.title, title))
        if (matches.length > 1) return { ok: false, error: `找到多个项目「${title}」，请指定项目 ID` }
        return { ok: false, error: '项目不存在或已被删除' }
      }
    } else if (options.activeProjectId) {
      project = workProjects.find(item => item.id === options.activeProjectId) ?? null
    } else if (workProjects.length === 1) {
      project = workProjects[0]
    }
    if (!project) return { ok: false, error: '请先指定要创建任务的项目' }
    if (project.status === 'archived') return { ok: false, error: '归档项目不可新增任务' }
    let stage: Stage | null = null
    if (target.stageId || target.stageTitle) {
      stage = findStage(project, target)
      if (!stage) return { ok: false, error: '阶段不存在或名称不唯一' }
    } else {
      stage = project.stages[0] ?? null
    }
    if (!stage) return { ok: false, error: '项目中没有可用的阶段' }
    return {
      ok: true,
      value: {
        action,
        target: { projectId: project.id, stageId: stage.id },
        labels: { projectTitle: project.title, stageTitle: stage.title },
      },
    }
  }

  const inbox = projects.filter(p => p.id === inboxId && p.isSystem && !p.isTemplate && p.status !== 'archived')
  if (action.type === 'task.transfer') {
    const source = findTask(inbox, target)
    const project = findProject(workProjects, target)
    const stage = project && findStage(project, target)
    if (!source || source.stage.id !== inboxStage || (target.taskTitle && !sameTitle(source.task.title,target.taskTitle)))
      return {ok:false,error:'临时任务不存在或名称不唯一，请指定收集箱中的任务'}
    if (!project || !stage || (target.projectTitle && !sameTitle(project.title,target.projectTitle)) ||
        (target.stageTitle && !sameTitle(stage.title,target.stageTitle))) return {ok:false,error:'转入项目或阶段不存在或名称不唯一'}
    return {ok:true,value:{action,target:{taskId:source.task.id,projectId:project.id,stageId:stage.id},
      labels:{taskTitle:source.task.title,projectTitle:project.title,stageTitle:stage.title}}}
  }
  const sources = target.projectId === inboxId || target.stageId === inboxStage ? inbox
    : target.projectId ? workProjects : [...workProjects,...inbox]
  const found = findTask(sources, target)
  if (!found) {
    const title = clean(target.taskTitle)
    const candidates = workProjects.flatMap(project => project.stages.flatMap(stage => stage.tasks
      .filter(task => !target.taskTitle || sameTitle(task.title, title))
      .map(task => `${project.title} / ${stage.title} / ${task.title}`)))
    if (candidates.length > 1) return { ok: false, error: `找到多个同名任务，请指定项目或任务 ID：${candidates.slice(0, 5).join('；')}` }
    return { ok: false, error: target.taskId ? '任务不存在或已被删除' : `未找到任务「${title || '未命名'}」` }
  }
  if (target.projectId && found.project.id !== target.projectId) return { ok: false, error: '任务不属于指定项目' }
  if (target.stageId && found.stage.id !== target.stageId) return { ok: false, error: '任务不属于指定阶段' }
  return {
    ok: true,
    value: {
      action,
      target: { projectId: found.project.id, stageId: found.stage.id, taskId: found.task.id },
      labels: {
        projectTitle: found.project.title,
        stageTitle: found.stage.title,
        taskTitle: found.task.title,
      },
    },
  }
}
