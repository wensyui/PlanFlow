import type { Priority, Project, ProjectStatus } from '../../types'
import { projectDateError, stageDateError } from '../validation'

export interface ProjectFields {
  title: string
  description: string
  category: string
  color: string
  priority: Priority
  status: ProjectStatus
  startDate: string
  endDate: string
}

export type ProjectWriteFailure = { ok: false; error: string }
export type ProjectWriteResult<T> = { ok: true; value: T } | ProjectWriteFailure

const PROJECT_STATUSES: readonly ProjectStatus[] = ['todo', 'active', 'paused', 'done', 'archived']
const PRIORITIES: readonly Priority[] = ['high', 'medium', 'low']

function fail(error: string): ProjectWriteFailure {
  return { ok: false, error }
}

export function isProjectWriteFailure<T>(result: ProjectWriteResult<T>): result is ProjectWriteFailure {
  return result.ok === false
}

export function projectFieldsOf(project: Project): ProjectFields {
  return {
    title: project.title,
    description: project.description,
    category: project.category,
    color: project.color,
    priority: project.priority,
    status: project.status,
    startDate: project.startDate,
    endDate: project.endDate,
  }
}

export function validateProjectFields(fields: ProjectFields): string | null {
  if (!fields.title.trim()) return '项目名称不能为空'
  if (fields.title.length > 200) return '项目名称不能超过 200 字符'
  if (fields.description.length > 5_000) return '项目说明不能超过 5000 字符'
  if (fields.category.length > 80) return '项目分类不能超过 80 字符'
  if (!PRIORITIES.includes(fields.priority)) return '项目优先级无效'
  if (!PROJECT_STATUSES.includes(fields.status)) return '项目状态无效'
  return projectDateError(fields.startDate, fields.endDate)
}

function normalized(fields: ProjectFields): ProjectWriteResult<ProjectFields> {
  const value: ProjectFields = {
    ...fields,
    title: fields.title.trim(),
    description: fields.description.trim(),
    category: fields.category.trim() || '个人项目',
    color: fields.color.trim() || '#6d75df',
    startDate: fields.startDate || '',
    endDate: fields.endDate || '',
  }
  const error = validateProjectFields(value)
  return error ? fail(error) : { ok: true, value }
}

export function createProjectInDocument(
  projects: Project[],
  fields: ProjectFields,
  projectId: string,
  stageId: string,
  today: string,
): ProjectWriteResult<{ projects: Project[]; project: Project }> {
  const parsed = normalized(fields)
  if (isProjectWriteFailure(parsed)) return fail(parsed.error)
  const value = parsed.value
  const project: Project = {
    id: projectId,
    title: value.title,
    description: value.description,
    category: value.category,
    color: value.color,
    priority: value.priority,
    status: value.status,
    startDate: value.startDate || today,
    endDate: value.endDate,
    stages: [{
      id: stageId,
      title: '阶段一',
      description: 'AI 创建的项目阶段',
      startDate: value.startDate || today,
      endDate: value.endDate,
      tasks: [],
    }],
  }
  return { ok: true, value: { projects: [project, ...projects], project } }
}

export function updateProjectInDocument(
  projects: Project[],
  projectId: string,
  fields: ProjectFields,
): ProjectWriteResult<{ projects: Project[]; project: Project }> {
  const current = projects.find(item => item.id === projectId)
  if (!current) return fail('项目不存在或已被删除')
  if (current.isSystem || current.isTemplate) return fail('系统项目或模板不可修改')
  const parsed = normalized(fields)
  if (isProjectWriteFailure(parsed)) return fail(parsed.error)
  const value = parsed.value
  for (const stage of current.stages) {
    const conflict = stageDateError(stage.startDate, stage.endDate, value.startDate, value.endDate)
    if (conflict) return fail(`项目日期与阶段「${stage.title}」冲突：${conflict}`)
  }
  const project: Project = {
    ...current,
    title: value.title,
    description: value.description,
    category: value.category,
    color: value.color,
    priority: value.priority,
    status: value.status,
    startDate: value.startDate,
    endDate: value.endDate,
  }
  return {
    ok: true,
    value: {
      projects: projects.map(item => item.id === projectId ? project : item),
      project,
    },
  }
}
