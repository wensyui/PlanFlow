export type Status = 'todo' | 'doing' | 'done' | 'paused'
export type Priority = 'high' | 'medium' | 'low'
export type ProjectStatus = 'todo' | 'active' | 'paused' | 'done' | 'archived'
export type QuadrantLevel = 'high' | 'low'
export interface Subtask { id: string; title: string; done: boolean; description?: string; children?: Subtask[] }
export interface PlannedSlot { start: string; end: string }
export interface Task {
  capturedOn?: string; interruptedOn?: string; shiftedTasks?: number
  allowParallel?: boolean
  timeLocked?: boolean
  reminderEnabled?: boolean
  id: string; title: string; description: string; status: Status; priority: Priority;
  startDate: string; dueDate: string; estimatedHours: number; completionCriteria: string;
  steps: string[]; cautions: string[]; subtasks: Subtask[]; notes: { id: string; date: string; content: string; updatedAt?: string }[];
  resources: { id: string; title: string; url: string }[];
  actualHours?: number; manualActualHours?: number; focusSeconds?: number; tags?: string[]; completedAt?: string;
  importance?: QuadrantLevel; urgency?: QuadrantLevel;
  plannedStart?: string; plannedEnd?: string; plannedSlots?: PlannedSlot[];
  checkinId?: string
}
export interface Stage { id: string; title: string; description: string; startDate: string; endDate: string; tasks: Task[] }
export interface Project {
  id: string; title: string; description: string; category: string; color: string; priority: Priority;
  status: ProjectStatus; startDate: string; endDate: string; stages: Stage[];
  isDemo?: boolean; pinned?: boolean; notes?: string; isTemplate?: boolean;
  isSystem?: boolean; planflowMeta?: PlanMeta
}
export interface Review {
  id: string; weekStart: string; done: string; unfinished: string; reasons: string; next: string; createdAt: string;
  updatedAt?: string; copiedFrom?: string; projectId?: string; projectTitle?: string
}

export interface OverdueMark {
  taskId: string
  /** First time a client observed the task as overdue; not a reconstructed historical timestamp. */
  firstOverdueAt: string
  firstOverdueDate: string
  projectId: string
  stageId: string
  taskTitle?: string
  projectTitle?: string
  stageTitle?: string
}

export const PLAN_META_PROJECT_ID = '__planflow_meta__'

export interface TimeEntry {
  id: string; taskId: string; projectId: string; stageId: string;
  startedAt: string; endedAt: string; seconds: number; copiedFrom?: string;
  taskTitle?: string; projectTitle?: string; stageTitle?: string;
  source?: 'timer-conflict' | 'manual'; note?: string; durationOnly?: boolean; actualHoursApplied?: boolean
}

export type PomodoroMode = 'focus' | 'short' | 'long'

export interface FocusSession {
  id: string; taskId?: string; projectId?: string; stageId?: string; mode: PomodoroMode;
  startedAt: string; endedAt: string; minutes: number; completed: boolean; copiedFrom?: string;
  taskTitle?: string; projectTitle?: string; stageTitle?: string;
  /** Exact active focus seconds; `minutes` is kept for display/legacy readers. */
  seconds?: number;
  /** Seconds already credited to the linked task's actual hours; 0/undefined means not credited. */
  creditedSeconds?: number
}

export interface ActiveTimer {
  taskId: string; projectId: string; stageId: string; startedAt: string;
  accumulatedSeconds: number; runningSince: string | null; deviceId: string
}

export interface ActivePomodoro {
  mode: PomodoroMode; taskId?: string; startedAt: string; endsAt: string | null;
  remainingSeconds: number | null; deviceId: string;
  /** Completed focus rounds in the current cycle (0..longBreakEvery). */
  cycleFocusCount?: number;
  /** Planned duration of this phase, captured when it starts. */
  minutes?: number;
  /** Stable id used to write exactly one focus record for this phase. */
  sessionId?: string
}

export interface PomodoroSettings {
  focusMinutes: number; shortBreakMinutes: number; longBreakMinutes: number;
  /** Number of completed focus rounds before a long break (2..12). */
  longBreakEvery: number
}

export type TombstoneKind = 'importantDay' | 'project' | 'timeEntry' | 'focusSession' | 'checkinRecord' | 'checkinTask' | 'review'

export interface Tombstone {
  id: string
  kind: TombstoneKind
  deletedAt: string
}

export interface HourlySummary {
  id: string
  month: string
  projectId: string
  stageId: string
  taskId: string
  projectTitle: string
  stageTitle: string
  taskTitle: string
  seconds: number
  entryCount: number
  entryIds: string[]
  entrySeconds: Record<string, number>
  absorbedIntoTask: boolean
  firstStartedAt: string
  lastEndedAt: string
  generatedAt: string
}

export interface CheckinSummary {
  id: string
  month: string
  taskId: string
  taskTitle: string
  checkedDays: number
  checkedCount: number
  dates: string[]
  recordIds: string[]
  firstDate: string
  lastDate: string
  generatedAt: string
}

export interface CheckinTask {
  allowMultiplePerDay?: boolean
  weekdaysOnly?: boolean
  reminderEnabled?: boolean
  reminderTime?: string
  reminderRescheduledAt?: string
  id: string; title: string; description: string; startDate: string; endDate: string;
  createdAt: string; updatedAt?: string; copiedFrom?: string
}

export interface CheckinRecord {
  id: string; taskId: string; date: string; checkedAt: string; copiedFrom?: string;
  timezoneOffsetMinutes?: number; timeZone?: string
}

export interface ReminderSettings {
  dailyPlanEnabled: boolean
  dailyPlanTime: string
  taskAdvanceDays: 0 | 1 | 3 | 7
  taskReminderTime: string
  overdueEnabled: boolean
}

export interface PlanMeta {
  reminderSettings?: ReminderSettings
  schemaVersion: 1
  reviews: Review[]
  timeEntries: TimeEntry[]
  focusSessions: FocusSession[]
  activeTimer: ActiveTimer | null
  activePomodoro: ActivePomodoro | null
  pomodoroSettings: PomodoroSettings
  importantDays?: import('./lib/importantDays').ImportantDay[]
  checkinTasks: CheckinTask[]
  checkinRecords: CheckinRecord[]
  tombstones?: Tombstone[]
  hourlySummaries?: HourlySummary[]
  checkinSummaries?: CheckinSummary[]
  overdueMarks?: OverdueMark[]
  legacyReviewsMigrated?: boolean
}
