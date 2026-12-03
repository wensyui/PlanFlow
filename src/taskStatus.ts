import type { Status, Task } from './types'
import { localDateString } from './date'

/**
 * 统一任务状态变更规则：
 * - 标记完成：任务与全部子任务一起完成，并记录完成日期。
 * - 重新打开（todo/doing/paused）：只改任务状态，保留子任务已完成状态。
 */
export function applyTaskStatus(task: Task, status: Status): Task {
  if (status === 'done') {
    const subtasks = task.subtasks.map(item => item.done ? item : { ...item, done: true })
    return { ...task, status, subtasks, completedAt: localDateString() }
  }
  const next = { ...task, status }
  delete next.completedAt
  return next
}
