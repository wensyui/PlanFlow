export type Status = 'todo' | 'doing' | 'done' | 'paused'
export type Priority = 'high' | 'medium' | 'low'
export interface Subtask { id: string; title: string; done: boolean }
export interface Task {
  id: string; title: string; description: string; status: Status; priority: Priority;
  startDate: string; dueDate: string; estimatedHours: number; completionCriteria: string;
  steps: string[]; cautions: string[]; subtasks: Subtask[]; notes: { id: string; date: string; content: string }[];
  resources: { id: string; title: string; url: string }[]
}
export interface Stage { id: string; title: string; description: string; startDate: string; endDate: string; tasks: Task[] }
export interface Project { id: string; title: string; description: string; category: string; color: string; priority: Priority; status: 'active' | 'paused' | 'done'; startDate: string; endDate: string; stages: Stage[]; isDemo?: boolean }
