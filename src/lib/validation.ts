import type { Project } from '../types'
import { taskTimeError } from './plan'

export function projectDateError(startDate: string, endDate: string): string | null {
  return startDate && endDate && endDate < startDate ? '项目开始日期不能晚于项目结束日期' : null
}

export function stageDateError(startDate: string, endDate: string, projectStart = '', projectEnd = ''): string | null {
  if (startDate && endDate && endDate < startDate) return '阶段开始日期不能晚于阶段结束日期'
  if (startDate && projectStart && startDate < projectStart) return `阶段开始日期不能早于项目开始日期（${projectStart}）`
  if (endDate && projectEnd && endDate > projectEnd) return `阶段结束日期不能晚于项目结束日期（${projectEnd}）`
  if (startDate && projectEnd && startDate > projectEnd) return `阶段开始日期不能晚于项目结束日期（${projectEnd}）`
  if (endDate && projectStart && endDate < projectStart) return `阶段结束日期不能早于项目开始日期（${projectStart}）`
  return null
}

/** Non-mutating validation used by import preview and historical-data diagnostics. */
export function validateProjectDateRanges(projects: Project[]): string[] {
  const issues: string[] = []
  for (const project of projects) {
    if (project.isSystem) continue
    const projectIssue = projectDateError(project.startDate, project.endDate)
    if (projectIssue) issues.push(`项目「${project.title}」：${projectIssue}`)
    for (const stage of project.stages) {
      const stageIssue = stageDateError(stage.startDate, stage.endDate, project.startDate, project.endDate)
      if (stageIssue) issues.push(`项目「${project.title}」/阶段「${stage.title}」：${stageIssue}`)
      for (const task of stage.tasks) {
        const taskIssue = taskTimeError(task, {
          projectStart: project.startDate,
          projectEnd: project.endDate,
          stageStart: stage.startDate,
          stageEnd: stage.endDate,
        })
        if (taskIssue) issues.push(`项目「${project.title}」/阶段「${stage.title}」/任务「${task.title}」：${taskIssue}`)
      }
    }
  }
  return issues
}
