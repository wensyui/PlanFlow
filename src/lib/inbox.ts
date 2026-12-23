import type { Project, Task } from '../types'

export const inboxId = '__planflow_inbox__'
export const inboxStage = '__planflow_capture__'

export function emptyInbox(): Project {
  return {
    id: inboxId, title: '临时任务', description: '', category: '系统', isSystem: true,
    priority: 'medium', status: 'active', color: '#df893a', startDate: '', endDate: '', stages: [{id:inboxStage,title:'收集箱',description:'',startDate:'',endDate:'',tasks:[]}],
  }
}

export function captureTask(list: Project[], task: Task): Project[] {
  const existing = list.find(p => p.id === inboxId)
  const inbox = existing ?? emptyInbox()
  const stage = inbox.stages.find(s => s.id === inboxStage) ?? {
    id: inboxStage, title: '收集箱', description: '', startDate: '', endDate: '', tasks: [],
  }
  const next = {...inbox, stages: [{...stage, tasks: [task, ...stage.tasks]}, ...inbox.stages.filter(s => s.id !== inboxStage)]}
  return existing ? list.map(p => p === existing ? next : p) : [...list, next]
}
