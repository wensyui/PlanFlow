export type Status = 'todo' | 'doing' | 'done' | 'paused'
export type Priority = 'high' | 'medium' | 'low'
export type ProjectStatus = 'todo' | 'active' | 'paused' | 'done' | 'archived'
export interface Subtask { id: string; title: string; done: boolean }
export interface Task {
  id: string; title: string; description: string; status: Status; priority: Priority;
  startDate: string; dueDate: string; estimatedHours: number; completionCriteria: string;
  steps: string[]; cautions: string[]; subtasks: Subtask[]; notes: { id: string; date: string; content: string }[];
  resources: { id: string; title: string; url: string }[];
  actualHours?: number; tags?: string[]; completedAt?: string
}
export interface Stage { id: string; title: string; description: string; startDate: string; endDate: string; tasks: Task[] }
export interface Project {
  id: string; title: string; description: string; category: string; color: string; priority: Priority;
  status: ProjectStatus; startDate: string; endDate: string; stages: Stage[];
  isDemo?: boolean; pinned?: boolean; notes?: string; isTemplate?: boolean
}
export interface Review {
  id: string; weekStart: string; done: string; unfinished: string; reasons: string; next: string; createdAt: string
}
