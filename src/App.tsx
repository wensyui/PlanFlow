import { applyStamps } from './lib/widgets'
import {command} from './components/workLog'
import {hasConflict,interval,rankTasks,type Draft} from './lib/workLog'
import { transferInboxTask } from './lib/inboxTransfer'
import { FloatingCapture } from './components/floatingCapture'
import { agendaKey, applyShifts, type Shift } from './lib/interrupt'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, Bell, CalendarCheck, CalendarDays, Check, CheckCircle2, Clock3,
  ChevronLeft, ChevronRight, Cloud,
  FolderKanban, LayoutDashboard, ListTodo, LogIn, LogOut,
  Settings, Target,
  PanelLeftClose, PanelLeftOpen,
  Search, Layers, BellRing, Timer, Plus, BookOpen, UserRound, X
} from 'lucide-react'
import type { ActivePomodoro, ActiveTimer, CheckinRecord, CheckinTask, FocusSession, PlanMeta, PlannedSlot, PomodoroMode, PomodoroSettings, Priority, Project, ProjectStatus, QuadrantLevel, Review, Stage, Status, Task, TimeEntry } from './types'
import { PLAN_META_PROJECT_ID } from './types'
import { cloneDemo } from './data'
import { isDateString, isDateTimeLocal, localDateString, localDateTimeString } from './date'
import { confirmDay, type ApplyDay } from './lib/ai/agent/dayCandidate'
import { loadPreferences } from './lib/ai/agent/preferences'
import { watchAndroidClose, consumeMobileBackPop, armMobileExit, nativeExitPending, prepareMobilePageNavigation, resetMobileRootExitArm, useMobileBackLayer, useMobileInputBackGuard } from './lib/mobileBackGuard'
import { androidStandaloneInfo, isAndroidStandalonePwa, isMobileUi } from './lib/mobileUi'
import { historyBoot, historyLog } from './lib/historyDebug'
import { clearAiPageCache } from './lib/ai/aiPageCache'
import { normalizeProjects, type NormalizeReport } from './normalize'
import { TaskToggle, TaskToggleContext } from './components/taskToggle'
import { applyTaskStatus } from './taskStatus'
import {
  CONFLICT_BACKUP_PREFIX, CORRUPT_BACKUP_PREFIX, PREIMPORT_BACKUP_PREFIX, PROJECTS_STORAGE_KEY,
  downloadJson, downloadText, getStorage, readRawProjects, saveProjects, saveRawBackup
} from './storage'
import { stableStringify, valuesEqual } from './stableJson'
import { applyPendingTimerEntries, duplicateProject, mergeProjectDocuments, mergeKeepingBoth, type MergeConflict } from './merge'
import { decideRemoteUpdate } from './syncDecision'
import {
  CLOUD_ACK_PREFIX, CLOUD_DRAFT_PREFIX, CLOUD_EMERGENCY_PREFIX,
  clearDraft, getTabId, readAck, readDraft, readEmergencyDraft,
  writeAck, writeDraft, writeEmergencyDraft,
  type CloudAck, type CloudDraft,
} from './cloudDraft'
import { ConfirmDialog, Modal, NavButton } from './components/common'
import { ProjectModal, StageModal } from './components/project'
import { PriorityNotice } from './components/priorityNotice'
import { insights } from './lib/ai/agent/supervisor'
import { TrafficCard } from './components/traffic'
import { HomePage } from './components/home'
import { ProjectPage } from './components/project-page'
import { ProjectListPage } from './components/project-list'
import { TaskDrawer, TaskModal } from './components/task'
import { FocusCenter } from './components/focus'
import { DayDialog, DayPage, DayStrip, type DayPanel } from './components/importantDays'
import { timing, occurrence, rank, type ImportantDay } from './lib/importantDays'
import { CheckinPage, type CheckinForm } from './components/checkin'
import { CaptureModal, InboxPage } from './components/inbox'
import { captureTask, inboxId, inboxStage } from './lib/inbox'
import { SchedulePage } from './components/schedule'
import { CalendarPage, MobileMorePage, ReviewHistoryPage, SettingsPage, StatsPage, TemplateEditorPage, TemplatesPage, builtInTemplates } from './components/pages'
import { DataManagementPage } from './components/dataManagement'
import type { DeleteOutcome } from './components/dataManagement'
import {
  addTaskSlot, allTasks, doneCount, emptyTask, fmt, removeTaskSlot, replaceTaskSlot, withTaskSlots,
  dateRangeError, projectStats, projectStatusLabel, taskTimeError, templateContentEqual, uid,
} from './lib/plan'
import { findScheduleConflict } from './lib/schedulePlan'
import { loadStoredReviews, sanitizeReviews, weekStartOf, weeklyReviewSummary } from './lib/reviews'
import { checkinDayInfo, checkinLimitReached, isCheckinActive } from './lib/checkin'
import { type SubtaskDrop, relocateSubtask, addSubtaskNode, allSubtasksDone, countSubtasks, findSubtaskNode, moveSubtaskNode, removeSubtaskNode, subtaskSearchText, toggleSubtaskTree, updateSubtaskTitle } from './lib/checklist'
import { resolveActiveTimers } from './lib/timer'
import { moveItemBy, moveItemTo } from './lib/reorder'
import { clearTemplateDraft, readTemplateDraft, writeTemplateDraft } from './lib/templateDraft'
import { manualActualHours, timedHours, totalActualHours } from './lib/actualHours'
import { projectDateError, stageDateError, validateProjectDateRanges } from './lib/validation'
import { findTaskRef, getPlanMeta, hasPlanMeta, mergeReviewsInto, migrateLegacyReviews, upsertPlanMeta, updatePlanMeta, elapsedTimerSeconds, formatDuration } from './lib/meta'
import { addTombstones, filterTombstonedMeta, mergeTombstones, releaseTombstonesForRestore, tombstoneIdSet } from './lib/tombstones'
import { pruneTaskMetaRefs, removeTaskFromDocument, snapshotTaskHistory } from './lib/taskWrites'
import { applyCleanup, previewCleanup } from './lib/dataCleanup'
import type { CleanupRequest, CleanupResult } from './lib/dataCleanup'
import { describeStorageEntry, utf8Bytes } from './lib/storageStats'
import { clearLegacyLocalCleanupLog, stripLegacyCleanupLogs } from './lib/legacyCleanup'
import { parseStoredProjects, type RestoreOutcome } from './lib/restoreCopy'
import { PAGE_TITLES, PAGE_PARENTS, isPrimaryPage, isSecondaryPage, pageFromHash, readInitialPage, type AppPage } from './lib/navigation'
import { createActivePomodoro, nextPhase, normalizePomodoroSettings, phaseLabel, phaseMinutes } from './lib/pomodoro'
import { activeFocusSeconds, applyFocusSession, removeFocusSession } from './lib/focusCredit'
import { isDemoOnlyOverdueHistory, mergeImportedOverdueMarks, mergeRestoredOverdueMarks, recordOverdueTasks, resetDemoKeepingHistory } from './lib/overdue'
import { applyServiceWorkerUpdate } from './sw-register'
import { buildProjectFromTemplate } from './lib/template'
import { isDirectAccountSwitch, isInteractiveInitialLogin } from './lib/account'
import { BACKUP_REMINDER_DAYS, backupDaysSince, dismissBackupReminder, markBackupExported, markFirstSeenDate, readBackupReminderDismissed, readFirstSeenDate, readLastBackupDate, shouldShowBackupReminder } from './lib/backupReminder'
import { ReminderPreferences } from './components/reminderSettings'
import { rescheduleCheckin, taskReminderKind } from './lib/reminders'
import { collectPushReminders } from './lib/webPush'
import { useTodayWidget } from './components/todayWidget'
import { AndroidActions, requestClockPermission } from './components/androidActions'
import { isAndroidApp, useAndroidNotifications } from './components/androidNotifications'
import { WebPushSettings } from './components/webPushSettings'
import { AiManagementPage } from './components/ai/aiManagement'
import { AiAssistantMark } from './components/ai/aiAssistantMark'
import { AiManagementMark } from './components/ai/aiManagementMark'
import { AiAssistantPage } from './components/ai/assistant/aiAssistantPage'
import { AI_ASSISTANT_UI_ENABLED, AI_WRITE_UI_ENABLED } from './lib/ai/aiAssistantConfig'
import { AiWriteSession } from './lib/ai/writeSession'
import { AiActionSession, type AiActionCandidate } from './lib/ai/actions'
import { deleteCheckinTaskFromDocument, createCheckinTaskInDocument } from './lib/ai/checkinWrites'
import { isAiWriteFailure } from './lib/ai/writeProtocol'
import type { AiWriteCandidate, AiWritePermission } from './lib/ai/writeOperations'
import { PUSH_CONSENT_VERSION, getBrowserPushSubscription, getPushPermission, isPushSupported, parsePushTarget, parsePushTargetMessage, readPushOwner, releaseBrowserPush, retryPendingPushRevoke, stripPushQuery, subscribeBrowserPush, type PushTaskTarget } from './lib/webPush'
import { submitPushSubscription } from './lib/pushApi'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined
const supabase: SupabaseClient | null = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null
const MAX_CLOUD_RETRIES = 3
const CLOUD_RETRY_DELAYS = [3000, 10000, 30000]
const AUTH_STARTUP_TIMEOUT_MS = 5000
const CLOUD_LOAD_TIMEOUT_MS = 10000
const SYNC_READ_TIMEOUT_MS = 10000
const SYNC_WRITE_TIMEOUT_MS = 15000
const READ_RETRY_DELAYS = [3000, 10000, 30000]
const MAX_READ_RETRIES = 3
const REALTIME_RETRY_DELAYS = [1000, 2000, 5000, 10000, 30000, 30000]
const MAX_REALTIME_RETRIES = 6
let pomodoroAudio: AudioContext | null = null
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
type CloudLoadStatus = 'idle' | 'loading' | 'ready' | 'error' | 'conflict'
type RealtimeStatus = 'idle' | 'connecting' | 'subscribed' | 'error' | 'closed'

interface CloudWriteAttempt {
  id: number
  epoch: number
  rev: number
  baseVersion: number
  controller: AbortController
  timedOut: boolean
}

interface CloudLoadQueryResult {
  data: { projects?: unknown; version?: unknown; updated_at?: unknown } | null
  error: { message: string } | null
}

interface SyncTraceEntry {
  at: number
  level: 'info' | 'warn' | 'error'
  event: string
  detail?: Record<string, unknown>
}

interface InitialLoad {
  projects: Project[]
  raw: string | null
  report: NormalizeReport | null
  parseError: boolean
  legacyCleanup: boolean
}

interface PendingImport {
  projects: Project[]
  report: NormalizeReport
  stats: { projects: number; stages: number; tasks: number }
  reviews?: Review[]
  dateIssues?: string[]
}

type ConflictReason = 'load' | 'save' | 'realtime' | 'tab'

interface ConflictState {
  reason: ConflictReason
  base: Project[] | null
  local: Project[]
  remote: Project[]
  remoteVersion: number | null
  remoteUpdatedAt: string | null
  remoteRaw: string | null
  repaired: boolean
  remoteLabel: string
  conflicts: MergeConflict[]
  otherDraft?: CloudDraft | null
}

interface LocalSource {
  kind: 'main' | 'draft' | 'emergency'
  label: string
  projects: Project[]
  draft?: CloudDraft
}

interface LocalSourceConflict {
  sources: LocalSource[]
  ack: CloudAck | null
}

interface TabConflict {
  other: CloudDraft
  localProjects: Project[]
}

interface LocalTabConflict {
  incoming: Project[]
  incomingRaw: string
}

interface ConfirmState {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
}

interface TimerBroadcast {
  sender: string
  sentAt: number
  kind: 'timer' | 'finished' | 'entry-deleted'
  activeTimer?: ActiveTimer | null
  entry?: TimeEntry
  entryId?: string
  taskId?: string
  seconds?: number
}

interface PomodoroBroadcast {
  sender: string
  kind: 'phase-completed' | 'state'
  fromStartedAt?: string
  fromMode?: PomodoroMode
  session?: FocusSession | null
  next?: ActivePomodoro
  active?: ActivePomodoro | null
}

interface PendingLoad {
  userId: string
  epoch: number
  allowLocalConflict: boolean
  ack: CloudAck | null
  sources: LocalSource[]
}

function loadInitialProjects(): InitialLoad {
  const raw = readRawProjects()
  if (!raw) return { projects: cloneDemo(), raw: null, report: null, parseError: false, legacyCleanup: false }
  const legacyCleanup = raw.includes('"cleanupLogs"')
  try {
    const parsed = JSON.parse(raw) as unknown
    const { projects, report } = normalizeProjects(parsed)
    const isArray = Array.isArray(parsed)
    const rawCount = isArray ? parsed.length : 0
    if (!isArray || (rawCount > 0 && projects.length === 0)) {
      return { projects: cloneDemo(), raw, report, parseError: true, legacyCleanup }
    }
    return { projects, raw, report, parseError: false, legacyCleanup }
  } catch {
    return { projects: cloneDemo(), raw, report: null, parseError: true, legacyCleanup: false }
  }
}

function isMeaningfulProjects(list: Project[]): boolean {
  if (list.length === 0) return false
  if (isDemoOnlyOverdueHistory(list)) return false
  if (list.some(project => !project.isDemo && (!project.isSystem || project.id===inboxId) && !project.isTemplate)) return true
  return stableStringify(list) !== stableStringify(cloneDemo())
}

function isPristineDemoProjects(list: Project[]): boolean {
  return valuesEqual(list, cloneDemo()) || isDemoOnlyOverdueHistory(list)
}

function sameProjectDocument(a: Project[], b: Project[]): boolean {
  if (a.length !== b.length) return false
  const byId = new Map(b.map(project => [project.id, project]))
  return a.every(project => {
    const other = byId.get(project.id)
    return Boolean(other) && valuesEqual(project, other)
  })
}


function App() {
  const [initialLoad] = useState(loadInitialProjects)
  const [projects, setProjects] = useState<Project[]>(initialLoad.projects)
  const [today, setToday] = useState(localDateString)
  const [requestedPage, setPageState] = useState<AppPage>(() => readInitialPage())
  const page = requestedPage === 'widgets' && !isAndroidApp ? 'home' : requestedPage
  const [calendarView, setCalendarView] = useState<'month' | 'week' | 'day'>('month')
  const [calendarCursor, setCalendarCursor] = useState(today)
  const [calendarSelected, setCalendarSelected] = useState(today)
  const [scheduleDate, setScheduleDate] = useState(today)
  const [projectView, setProjectView] = useState<'list' | 'kanban' | 'timeline'>('list')
  const [taskFilter, setTaskFilter] = useState<{ status: 'all' | Status; priority: 'all' | Priority; tag: string }>({ status: 'all', priority: 'all', tag: '' })
  const [showStageModal, setShowStageModal] = useState<{ projectId: string; stage?: Stage } | null>(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [workText,setWorkText]=useState('')
  const [focusPanelOpen, setFocusPanelOpen] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [reviewForm, setReviewForm] = useState({ done: '', unfinished: '', reasons: '', next: '', projectId: '' })
  const [activeProjectId, setActiveProjectId] = useState(initialLoad.projects[0]?.id ?? '')
  const [selectedTask, setSelectedTask] = useState<{ projectId: string; stageId: string; taskId: string } | null>(null)
  const [expandedStages, setExpandedStages] = useState<string[]>(['st2', 'st3'])
  const [search, setSearch] = useState('')
  const [showProjectModal, setShowProjectModal] = useState(false)
  const [showTaskModal, setShowTaskModal] = useState<{ projectId: string; stageId: string; task?: Task } | null>(null)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [templateDraft, setTemplateDraft] = useState<{ source: Project; draft: Project } | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [toast, setToast] = useState('')
  const [swUpdateReady, setSwUpdateReady] = useState(false)
  const [backupReminder, setBackupReminder] = useState<{ days: number | null } | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [cloudUserId, setCloudUserId] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [localStatus, setLocalStatus] = useState<SaveStatus>('idle')
  const [draftPending, setDraftPending] = useState(false)
  const [cloudStatus, setCloudStatus] = useState<SaveStatus>('idle')
  const [cloudLoadStatus, setCloudLoadStatus] = useState<CloudLoadStatus>('idle')
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('idle')
  const [startupReady, setStartupReady] = useState(() => !supabase)
  const [sessionResolved,setSessionResolved] = useState(!supabase)
  const androidOwner = startupReady && sessionResolved ? cloudUserId ?? (userEmail ? null : 'local') : null
  const androidReady = !!androidOwner && (!cloudUserId || cloudLoadStatus === 'ready')
  const pushTargetHandledRef = useRef(false)
  const lastCloudUserIdRef = useRef<string | null>(null)
  const [cloudRepairPending, setCloudRepairPending] = useState(false)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [conflictConfirm, setConflictConfirm] = useState(false)
  const [tabConflict, setTabConflict] = useState<TabConflict | null>(null)
  const [tabConflictOpen, setTabConflictOpen] = useState(false)
  const [tabConflictConfirm, setTabConflictConfirm] = useState(false)
  const [localTabConflict, setLocalTabConflict] = useState<LocalTabConflict | null>(null)
  const [localSourceConflict, setLocalSourceConflict] = useState<LocalSourceConflict | null>(null)
  const [localSourceOpen, setLocalSourceOpen] = useState(false)
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false)
  const [remoteUpdateAvailable, setRemoteUpdateAvailable] = useState(false)
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState | null>(null)
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(
    () => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )

  const revRef = useRef(0)
  const epochRef = useRef(0)
  const lastObservedRef = useRef<string | null>(null)
  const localSnapshotRef = useRef<string | null>(null)
  const cloudSnapshotRef = useRef<string | null>(null)
  const cloudAckedRevRef = useRef(0)
  const cloudBaseVersionRef = useRef(0)
  const cloudAckProjectsRef = useRef<Project[] | null>(null)
  const cloudAckUpdatedAtRef = useRef<string | null>(null)
  const cloudPendingRef = useRef<{ rev: number; payload: string } | null>(null)
  const cloudWriteAttemptRef = useRef<CloudWriteAttempt | null>(null)
  const cloudWriteAttemptSeqRef = useRef(0)
  const cloudNeedsReconcileRef = useRef(false)
  const cloudDebounceRef = useRef<number | null>(null)
  const cloudRetryTimerRef = useRef<number | null>(null)
  const cloudRetryCountRef = useRef(0)
  const cloudRetryExhaustedRef = useRef(false)
  const cloudReadRetryTimerRef = useRef<number | null>(null)
  const cloudReadRetryCountRef = useRef(0)
  const cloudReadRetryExhaustedRef = useRef(false)
  const cloudRepairPendingRef = useRef(false)
  const cloudLoadStatusRef = useRef<CloudLoadStatus>('idle')
  const startupReadyRef = useRef(!supabase)
  const cloudLoadEpochRef = useRef(0)
  const allowLocalConflictRef = useRef(false)
  const draftRef = useRef<CloudDraft | null>(null)
  const draftStampRef = useRef<string | null>(null)
  const tabIdRef = useRef(getTabId())
  const timerChannelRef = useRef<BroadcastChannel | null>(null)
  const pomodoroChannelRef = useRef<BroadcastChannel | null>(null)
  const templateDraftLoadedRef = useRef<string | null>(null)
  const authSeqRef = useRef(0)
  const savePausedRef = useRef(false)
  const remotePendingRef = useRef<{ version: number; projects: Project[]; updatedAt: string | null } | null>(null)
  const resyncRef = useRef(false)
  const resyncAttemptRef = useRef(0)
  const realtimeChannelRef = useRef<RealtimeChannel | null>(null)
  const realtimeGenerationRef = useRef(0)
  const realtimeStatusRef = useRef<RealtimeStatus>('idle')
  const realtimeRetryTimerRef = useRef<number | null>(null)
  const realtimeRetryCountRef = useRef(0)
  const realtimeErrorNotifiedRef = useRef(false)
  const realtimeUserIdRef = useRef<string | null>(null)
  const syncTraceRef = useRef<SyncTraceEntry[]>([])
  const pendingLoadRef = useRef<PendingLoad | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const draftErrorNotifiedRef = useRef(false)
  const userRef = useRef<{ id: string | null; email: string | null }>({ id: null, email: null })
  const projectsRef = useRef(projects)
  const aiWriteSessionRef = useRef<AiWriteSession | null>(null)
  if (!aiWriteSessionRef.current) aiWriteSessionRef.current = new AiWriteSession()
  const aiActionSessionRef = useRef<AiActionSession | null>(null)
  if (!aiActionSessionRef.current) aiActionSessionRef.current = new AiActionSession()
  const startupHandledRef = useRef(false)
  const localErrorNotifiedRef = useRef(false)
  const localWriteBlockedRef = useRef(false)
  const localTabConflictRef = useRef(false)
  const legacyCloudCleanupPendingRef = useRef(false)

  function logSync(level: SyncTraceEntry['level'], event: string, detail?: Record<string, unknown>) {
    const entry: SyncTraceEntry = { at: Date.now(), level, event, detail }
    const trace = syncTraceRef.current
    trace.push(entry)
    if (trace.length > 200) trace.splice(0, trace.length - 200)
    const method = level === 'error' ? console.error : level === 'warn' ? console.warn : console.debug
    method('[PlanFlow sync]', event, detail ? JSON.stringify(detail) : '')
  }

  function setRealtimeStatusState(status: RealtimeStatus) {
    realtimeStatusRef.current = status
    setRealtimeStatus(status)
  }

  function clearRealtimeRetry() {
    if (realtimeRetryTimerRef.current !== null) {
      window.clearTimeout(realtimeRetryTimerRef.current)
      realtimeRetryTimerRef.current = null
    }
  }

  function disposeRealtime(reason: string, updateStatus = true) {
    realtimeGenerationRef.current += 1
    clearRealtimeRetry()
    realtimeRetryCountRef.current = 0
    realtimeErrorNotifiedRef.current = false
    realtimeUserIdRef.current = null
    const channel = realtimeChannelRef.current
    realtimeChannelRef.current = null
    if (channel && supabase) void supabase.removeChannel(channel)
    if (updateStatus) setRealtimeStatusState('idle')
    logSync('info', 'realtime-dispose', { reason })
  }

  function scheduleRealtimeReconnect(reason: string) {
    if (!supabase || !userRef.current.id) return
    if (realtimeRetryCountRef.current >= MAX_REALTIME_RETRIES) {
      setRealtimeStatusState('error')
      if (!realtimeErrorNotifiedRef.current) {
        realtimeErrorNotifiedRef.current = true
        notify('实时同步已中断，请点击同步状态手动重连')
      }
      logSync('error', 'realtime-retry-exhausted', { reason, attempts: realtimeRetryCountRef.current })
      return
    }
    const delay = REALTIME_RETRY_DELAYS[Math.min(realtimeRetryCountRef.current, REALTIME_RETRY_DELAYS.length - 1)]
    realtimeRetryCountRef.current += 1
    if (!realtimeErrorNotifiedRef.current) {
      realtimeErrorNotifiedRef.current = true
      notify('实时同步连接中断，正在重连…')
    }
    clearRealtimeRetry()
    realtimeRetryTimerRef.current = window.setTimeout(() => {
      realtimeRetryTimerRef.current = null
      if (!supabase || !userRef.current.id) return
      void connectRealtime(`retry:${reason}`)
    }, delay)
    logSync('warn', 'realtime-retry-scheduled', { reason, delay, attempt: realtimeRetryCountRef.current })
  }

  async function connectRealtime(reason: string) {
    if (!supabase) return
    const userId = userRef.current.id
    if (!userId) return
    if (realtimeStatusRef.current === 'subscribed' || realtimeStatusRef.current === 'connecting') return
    const generation = ++realtimeGenerationRef.current
    clearRealtimeRetry()
    const previous = realtimeChannelRef.current
    realtimeChannelRef.current = null
    if (previous) {
      try {
        await supabase.removeChannel(previous)
      } catch {
        // A stale channel may already be closed.
      }
    }
    if (generation !== realtimeGenerationRef.current || userRef.current.id !== userId) return
    realtimeUserIdRef.current = userId
    setRealtimeStatusState('connecting')
    logSync('info', 'realtime-connect', { reason, generation, userId })
    const channel = supabase.channel(`planflow-${userId}`)
    realtimeChannelRef.current = channel
    channel
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_projects', filter: `user_id=eq.${userId}` }, payload => {
        handleRealtimeUpdate(payload, userId, generation)
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_projects', filter: `user_id=eq.${userId}` }, payload => {
        handleRealtimeInsert(payload, userId, generation)
      })
      .subscribe((status, error) => {
        if (generation !== realtimeGenerationRef.current || userRef.current.id !== userId) return
        if (status === 'SUBSCRIBED') {
          clearRealtimeRetry()
          realtimeRetryCountRef.current = 0
          realtimeErrorNotifiedRef.current = false
          setRealtimeStatusState('subscribed')
          logSync('info', 'realtime-subscribed', { reason, generation })
          void resumeSync('subscribed')
          return
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeStatusState(status === 'CLOSED' ? 'closed' : 'error')
          logSync('error', 'realtime-status', {
            reason,
            generation,
            status,
            error: error instanceof Error ? error.message : error ? String(error) : '',
          })
          scheduleRealtimeReconnect(`${status.toLowerCase()}:${reason}`)
        }
      })
  }

  function ensureRealtime(reason: string) {
    if (!supabase || !userRef.current.id) return
    if (realtimeStatusRef.current === 'subscribed' || realtimeStatusRef.current === 'connecting') return
    void connectRealtime(reason)
  }

  function handleRealtimeUpdate(
    payload: { new: { projects?: unknown; version?: unknown; updated_at?: unknown } },
    userId: string,
    generation: number,
  ) {
    if (generation !== realtimeGenerationRef.current || userRef.current.id !== userId) return
    if (cloudLoadStatusRef.current !== 'ready') return
    if (savePausedRef.current) return
    const row = payload.new
    if (!Array.isArray(row.projects)) return
    if (typeof row.version !== 'number' || !Number.isFinite(row.version)) return
    if (row.version <= cloudBaseVersionRef.current) return
    const normalized = normalizeProjects(row.projects)
    if (row.projects.length > 0 && normalized.projects.length === 0) {
      notify('云端推送的数据无法识别，已忽略')
      logSync('warn', 'realtime-update-invalid', { userId, version: row.version })
      return
    }
    if (normalized.report.changed) {
      const backupKey = saveRawBackup(JSON.stringify(row.projects), CORRUPT_BACKUP_PREFIX)
      if (!backupKey) {
        notify('云端推送的数据需要修复，但原始数据备份失败，已忽略')
        return
      }
      notify('收到需要修复的云端数据，原始数据已备份')
    }
    const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : null
    const remote = normalized.projects
    const decision = decideRemoteUpdate({
      baseVersion: cloudBaseVersionRef.current,
      incomingVersion: row.version,
      incomingProjects: remote,
      localProjects: projectsRef.current,
      ackProjects: cloudAckProjectsRef.current,
      localDirty: isCloudDirty(),
    })
    logSync('info', 'realtime-update', {
      userId,
      version: row.version,
      decision,
      baseVersion: cloudBaseVersionRef.current,
    })
    if (decision === 'ignore') return
    if (decision === 'ack') {
      acceptAcknowledgedRemote(row.version, updatedAt, remote)
      return
    }
    if (decision === 'apply') {
      applyCloudSnapshot(remote, row.version, updatedAt)
      return
    }
    if (cloudPendingRef.current) {
      remotePendingRef.current = { version: row.version, projects: remote, updatedAt }
      setRemoteUpdateAvailable(true)
      notify('云端有新版本，本地保存时会自动合并或提示冲突')
      return
    }
    pendingConflictFromRemote({
      reason: 'realtime',
      base: cloudAckProjectsRef.current,
      local: projectsRef.current,
      remote,
      remoteVersion: row.version,
      updatedAt,
      remoteRaw: JSON.stringify(row.projects),
      repaired: normalized.report.changed,
      remoteLabel: '云端',
    })
  }

  function handleRealtimeInsert(
    payload: { new: { projects?: unknown; version?: unknown } },
    userId: string,
    generation: number,
  ) {
    if (generation !== realtimeGenerationRef.current || userRef.current.id !== userId) return
    if (cloudLoadStatusRef.current !== 'ready') return
    if (savePausedRef.current) return
    const row = payload.new
    if (!Array.isArray(row.projects)) return
    if (typeof row.version !== 'number' || !Number.isFinite(row.version)) return
    // INSERT only marks that a cloud row now exists. Reuse the normal GET and
    // decision path so local unsynced data is still protected.
    if (row.version <= cloudBaseVersionRef.current) return
    void resumeSync('realtime')
  }

  // Page navigation is mirrored into the URL hash and browser history so the
  // mobile back gesture, internal back button and refresh all agree.
  useMobileInputBackGuard()
  useMobileBackLayer(notificationsOpen, () => setNotificationsOpen(false))
  const pageRef = useRef<AppPage>(page)
  pageRef.current = page
  const pageIndexRef = useRef(0)
  function navigate(next: AppPage, options: { replace?: boolean } = {}) {
    if (next === pageRef.current) { resetMobileRootExitArm(); setPageState(next); return }
    // A guard sentinel is only valid while its layer is open. Fold it into the
    // page we are about to show instead of pushing on top of it.
    resetMobileRootExitArm()
    const from = pageRef.current
    const targetRoot = isMobileUi() && isPrimaryPage(next)
    const foldGuard = prepareMobilePageNavigation()
    if (targetRoot) pageIndexRef.current = 0
    else if (!options.replace) pageIndexRef.current += 1
    const state = {
      planflowPage: next,
      planflowIndex: pageIndexRef.current,
      ...(isMobileUi() ? { planflowRootGuarded: true } : {}),
    }
    // Primary mobile pages replace one shared root entry. Secondary pages keep
    // normal push/pop history so their back button still reaches the parent.
    const mode = options.replace || targetRoot || foldGuard ? 'replace' : 'push'
    historyLog('navigate', { from, next, mode, foldGuard, targetRoot, index: pageIndexRef.current })
    if (mode === 'replace') window.history.replaceState(state, '', `#${next}`)
    else window.history.pushState(state, '', `#${next}`)
    resetMobileRootExitArm()
    pageRef.current = next
    setPageState(next)
    if (!options.replace) window.scrollTo({ top: 0, behavior: 'auto' })
  }
  const setPage = navigate
  function goBack() {
    if (prepareMobilePageNavigation()) {
      navigate(PAGE_PARENTS[pageRef.current] ?? 'home', { replace: true })
      return
    }
    if (pageIndexRef.current > 0) { window.history.back(); return }
    navigate(PAGE_PARENTS[pageRef.current] ?? 'home', { replace: true })
  }
  const secondaryPage = isSecondaryPage(page)
  useEffect(() => {
    const info = androidStandaloneInfo()
    const asset = document.querySelector<HTMLScriptElement>('script[type="module"]')?.getAttribute('src') || ''
    historyBoot({
      page: pageRef.current,
      asset,
      controller: navigator.serviceWorker?.controller?.scriptURL || null,
      android: info.android,
      mobile: info.mobile,
      modes: { standalone: info.standalone, fullscreen: info.fullscreen, minimalUi: info.minimalUi, browser: info.browser },
      installed: info.installed,
      referrerKind: info.referrer
        ? (info.referrer.startsWith('android-app://') ? 'android-app'
          : info.referrer.startsWith(window.location.origin) ? 'same-origin' : 'external')
        : 'none',
    })
  }, [])


  async function recoverPushSubscription() {
    const userId = userRef.current.id
    const publicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || ''
    if (!userId || !publicKey || !isPushSupported() || getPushPermission() !== 'granted') return
    if (readPushOwner() !== userId) return
    try {
      const existing = await getBrowserPushSubscription()
      if (existing) return
      const token = await getCloudAccessToken()
      if (!token) return
      const subscription = await subscribeBrowserPush(publicKey)
      await submitPushSubscription({
        subscription,
        vapidPublicKey: publicKey,
        userAgent: navigator.userAgent,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        consentVersion: PUSH_CONSENT_VERSION,
      }, token)
      window.dispatchEvent(new Event('planflow:push-resubscribed'))
    } catch {
      // The settings panel surfaces a retryable error; background recovery is silent.
    }
  }

  function openPushTarget(target: PushTaskTarget, announce = true): boolean {
    const ref = findTaskRef(projectsRef.current, target.taskId)
    if (!ref || ref.project.id !== target.projectId || ref.stage.id !== target.stageId) {
      if (announce) notify('提醒任务不存在，或当前账号无权访问')
      return false
    }
    setActiveProjectId(ref.project.id)
    setPage('projects')
    setSelectedTask({ projectId: ref.project.id, stageId: ref.stage.id, taskId: ref.task.id })
    if (announce) notify(`已打开提醒任务：${ref.task.title}`)
    return true
  }

  useEffect(() => {
    if (!startupReady || pushTargetHandledRef.current) return
    if (supabase && userEmail && cloudLoadStatus === 'loading') return
    const target = parsePushTarget(window.location.search)
    if (!target) return
    pushTargetHandledRef.current = true
    openPushTarget(target)
    window.history.replaceState(window.history.state, '', stripPushQuery(window.location.href))
  }, [startupReady, userEmail, cloudLoadStatus, projects])

  useEffect(() => {
    if (!isPushSupported()) return
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PLANFLOW_PUSH_RESUBSCRIBE') {
        void recoverPushSubscription()
        return
      }
      if (event.data?.type === 'PLANFLOW_OPEN_PAGE' && (event.data.page === 'schedule' || event.data.page === 'today' || event.data.page === 'checkin' || event.data.page === 'important-days')) {
        if (event.data.page === 'schedule') setScheduleDate(localDateString())
        setPage(event.data.page === 'today' ? 'home' : event.data.page)
        return
      }
      const target = parsePushTargetMessage(event.data)
      if (target) openPushTarget(target)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])

  useEffect(() => {
    if (!startupReady || !cloudUserId) return
    void retryPendingPushRevoke()
    void recoverPushSubscription()
  }, [startupReady, cloudUserId])

  const previousAiUserRef = useRef<string | null>(null)
  useEffect(() => {
    if (previousAiUserRef.current && previousAiUserRef.current !== cloudUserId) {
      clearAiPageCache(previousAiUserRef.current)
    }
    if (!cloudUserId) clearAiPageCache()
    previousAiUserRef.current = cloudUserId
  }, [cloudUserId])

  useEffect(() => {
    aiWriteSessionRef.current?.reset()
  }, [cloudUserId])

  useEffect(() => {
    const previous = lastCloudUserIdRef.current
    lastCloudUserIdRef.current = cloudUserId
    if (!previous || previous === cloudUserId || !isPushSupported()) return
    const owner = readPushOwner()
    if (!owner || owner === cloudUserId) return
    void releaseBrowserPush(owner)
  }, [cloudUserId])

  useEffect(() => {
    const initial = pageRef.current
    const existing = window.history.state as {
      planflowPage?: AppPage
      planflowIndex?: number
      planflowRootGuard?: boolean
      planflowRootGuarded?: boolean
      [key: string]: unknown
    } | null
    const existingState = existing
      ? Object.fromEntries(Object.entries(existing).filter(([key]) => (
        key !== 'planflowGuard' && key !== 'planflowExit' && key !== 'planflowRootGuard'
      )))
      : {}
    const samePage = existing?.planflowPage === initial && typeof existing.planflowIndex === 'number'
    let index = samePage ? Number(existing?.planflowIndex) : 0
    const navigationType = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type
    const standalonePwa = isAndroidStandalonePwa()
    const externalReferrer = Boolean(document.referrer) && !document.referrer.startsWith(window.location.origin)

    // Only rebuild parents that really exist in PAGE_PARENTS, deepest first.
    const parentChain: AppPage[] = []
    const seen = new Set<AppPage>([initial])
    let cursor = PAGE_PARENTS[initial]
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      parentChain.unshift(cursor)
      cursor = PAGE_PARENTS[cursor]
    }

    // A standalone PWA relaunch can restore state while its history was reset.
    // Never reset on history.length alone: require matching state, a cold
    // navigation, and a non-zero index.
    const staleStandaloneIndex = standalonePwa && navigationType !== 'back_forward'
      && window.history.length <= 1 && samePage && index > 0
    if (staleStandaloneIndex) index = 0

    const coldLaunch = isMobileUi() && index === 0 && (navigationType !== 'reload'||(standalonePwa&&window.history.length<=1)) && parentChain.length > 0
    const needsParent = coldLaunch && (standalonePwa || !externalReferrer)

    // Mobile primary pages share one root entry. Keep one guard entry below it
    // so the first system back can be intercepted without visiting old tabs.
    const guardReset = standalonePwa && window.history.length <= 1
    const alreadyGuarded = existing?.planflowRootGuarded === true
      && existing?.planflowRootGuard !== true
      && !guardReset
    const needsRootGuard = isMobileUi() && !alreadyGuarded && (isPrimaryPage(initial) || needsParent)
    historyLog('mount', {
      initial, index, existingIndex: existing?.planflowIndex ?? null, navigationType, standalonePwa,
      externalReferrer, staleStandaloneIndex, chain: parentChain.join('>'), needsParent,
      alreadyGuarded, guardReset, needsRootGuard,
    })

    if (needsRootGuard) {
      const guardPage = needsParent ? parentChain[0] : initial
      window.history.replaceState({
        ...existingState,
        planflowPage: guardPage,
        planflowIndex: 0,
        planflowRootGuard: true,
        planflowRootGuarded: true,
      }, '', `#${guardPage}`)
      if (needsParent) {
        for (let i = 0; i < parentChain.length; i += 1) {
          window.history.pushState({
            ...existingState,
            planflowPage: parentChain[i],
            planflowIndex: i,
            planflowRootGuarded: true,
          }, '', `#${parentChain[i]}`)
        }
        index = parentChain.length
      } else {
        index = 0
      }
      pageIndexRef.current = index
      window.history.pushState({
        ...existingState,
        planflowPage: initial,
        planflowIndex: index,
        planflowRootGuarded: true,
      }, '', `#${initial}`)
    } else if (needsParent) {
      window.history.replaceState({
        ...existingState,
        planflowPage: parentChain[0],
        planflowIndex: 0,
        planflowRootGuarded: true,
      }, '', `#${parentChain[0]}`)
      for (let i = 1; i < parentChain.length; i += 1) {
        window.history.pushState({
          ...existingState,
          planflowPage: parentChain[i],
          planflowIndex: i,
          planflowRootGuarded: true,
        }, '', `#${parentChain[i]}`)
      }
      index = parentChain.length
      pageIndexRef.current = index
      window.history.pushState({
        ...existingState,
        planflowPage: initial,
        planflowIndex: index,
        planflowRootGuarded: true,
      }, '', `#${initial}`)
    } else {
      pageIndexRef.current = index
      window.history.replaceState({
        ...existingState,
        planflowPage: initial,
        planflowIndex: index,
        ...(isMobileUi() ? { planflowRootGuarded: true } : {}),
      }, '', `#${initial}`)
    }
    historyLog('mount result', { index, chain: parentChain.join('>'), needsParent, staleStandaloneIndex, needsRootGuard })
    const onPop = (event: PopStateEvent) => {
      const rootBeforePop = isMobileUi() && isPrimaryPage(pageRef.current)
      const state = event.state as { planflowPage?: AppPage; planflowIndex?: number } | null
      const hashPage = pageFromHash(window.location.hash)
      // A direct fragment link creates a state-less entry and must be followed.
      // A real guarded back lands on an app/guard entry with page state.
      const fragmentNavigation = !state?.planflowPage && hashPage !== pageRef.current
      const forwardNavigation = typeof state?.planflowIndex === 'number'
        && state.planflowIndex > pageIndexRef.current
      historyLog('popstate', {
        page: pageRef.current, index: pageIndexRef.current, rootBeforePop,
        fragmentNavigation, forwardNavigation,
      })
      if (consumeMobileBackPop(event)) { historyLog('popstate result', { result: 'backGuard' }); return }
      if (rootBeforePop && !fragmentNavigation && !forwardNavigation) {
        if(nativeExitPending()){
          resetMobileRootExitArm()
          return
        }
        pageIndexRef.current=0
        armMobileExit(pageRef.current)
        notify('再按一次退出')
        historyLog('popstate result', { result: 'rootBack' })
        return
      }
      resetMobileRootExitArm()
      const next = state?.planflowPage ?? hashPage
      pageIndexRef.current = typeof state?.planflowIndex === 'number' ? state.planflowIndex : 0
      pageRef.current = next
      setPageState(next)
      // Give state-less fragment entries the same markers as normal app
      // entries so the next back press is not mistaken for a fragment move.
      if (fragmentNavigation && isMobileUi()) {
        window.history.replaceState({
          planflowPage: next,
          planflowIndex: pageIndexRef.current,
          planflowRootGuarded: true,
        }, '', `#${next}`)
        historyLog('popstate state normalize', { next, index: pageIndexRef.current })
      }
      window.scrollTo({ top: 0, behavior: 'auto' })
      historyLog('popstate navigate', { next, index: pageIndexRef.current })
    }
    const lifecycle=()=>{
      resetMobileRootExitArm()
      historyLog('visibility',{visible:!document.hidden})
    }
    const stopClose=watchAndroidClose(()=>{
      if(isPrimaryPage(pageRef.current)&&history.length<=1){
        armMobileExit(pageRef.current)
        notify('再按一次退出')
      }else if(isPrimaryPage(pageRef.current)||pageIndexRef.current>0)window.history.back()
      else goBack()
    })
    document.addEventListener('visibilitychange',lifecycle)
    window.addEventListener('pageshow',lifecycle)
    window.addEventListener('popstate', onPop)
    return () => {
      stopClose()
      document.removeEventListener('visibilitychange',lifecycle)
      window.removeEventListener('pageshow',lifecycle)
      window.removeEventListener('popstate', onPop)
    }
  }, [])

  const planMeta = useMemo(() => getPlanMeta(projects), [projects])
  const reviews = planMeta.reviews
  const [lastInsert,setLastInsert]=useState<{key:string;changes:Shift[];id:string}|null>(null)
  function undoInsert(){
    if(!lastInsert) return
    if(lastInsert.key!==agendaKey(projectsRef.current)){
      setLastInsert(null)
      return notify('排程已变化，无法安全撤销')
    }
    updateProjects(list=>applyShifts(list,lastInsert.changes,true).map(p=>p.id!==inboxId?p:{...p,stages:p.stages.map(s=>({...s,tasks:s.tasks.map(t=>t.id===lastInsert.id?withTaskSlots({...t,status:'todo',interruptedOn:undefined,shiftedTasks:undefined},[]):t)}))}))
    setLastInsert(null)
    notify('已恢复原排程，临时任务保留在今天')
  }
  const [captureOpen,setCaptureOpen] = useState(false)
  const inboxTasks = projects.find(p=>p.id===inboxId)?.stages.find(s=>s.id===inboxStage)?.tasks ?? []
  const openInboxTask = (task:Task) => setSelectedTask({projectId:inboxId,stageId:inboxStage,taskId:task.id})
  const taskProjects = useMemo(()=>projects.filter(p=>!p.isTemplate && (!p.isSystem || p.id===inboxId)),[projects])
  const workProjects = useMemo(() => projects.filter(p => !p.isTemplate && !p.isSystem), [projects])
  const templates = useMemo(() => projects.filter(p => p.isTemplate && !p.isSystem), [projects])
  const editingTemplate = editingTemplateId ? templates.find(template => template.id === editingTemplateId) ?? null : null
  const templateProjectOptions = useMemo(() => [
    ...builtInTemplates.map(item => ({ id: `builtin:${item.key}`, title: item.title, project: item.project })),
    ...templates.map(template => ({ id: `user:${template.id}`, title: template.title, project: template })),
  ], [templates])
  const projectCategories = useMemo(() => [...new Set(workProjects.map(project => project.category).filter(Boolean))], [workProjects])
  const tagOptions = useMemo(() => [...new Set(workProjects.flatMap(project => project.stages.flatMap(stage => stage.tasks.flatMap(task => task.tags ?? []))))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [workProjects])
  const checkinTaskLinks = useMemo(() => {
    const links = new Map<string, string>()
    for (const project of projects) for (const stage of project.stages) for (const task of stage.tasks) {
      if (task.checkinId && !links.has(task.checkinId)) links.set(task.checkinId, task.title)
    }
    return links
  }, [projects])
  const templateEditorProject = templateDraft?.draft ?? editingTemplate
  const androidSettings = useAndroidNotifications(projects, androidOwner, androidReady, cloudBaseVersionRef.current,
    isAndroidApp && !!cloudUserId && androidReady && !draftPending && !cloudRepairPending && !conflict && !tabConflict &&
      !localTabConflict && !localSourceConflict && cloudStatus!=='saving' && cloudStatus!=='error' && !isCloudDirty(),
    getCloudAccessToken)
  const widgetSettings = useTodayWidget(projects,today,androidOwner,androidReady,cloudBaseVersionRef.current,!isAndroidApp||!cloudUserId||draftPending||isCloudDirty(),
    Boolean(conflict || tabConflict || localTabConflict || localSourceConflict || cloudRepairPending),
    operations=>updateProjects(prev=>updatePlanMeta(prev,meta=>applyStamps(meta,operations))),
    (page,taskId)=>{
      if(page==='important-days'){
        navigate(page)
        if(taskId && getPlanMeta(projectsRef.current).importantDays?.some(d=>d.id===taskId && !d.archived))openDay({id:taskId,view:'detail'})
        return
      }
      const ref=taskId && findTaskRef(projectsRef.current,taskId)
      if(ref)openPushTarget({projectId:ref.project.id,stageId:ref.stage.id,taskId:ref.task.id},false)
      else navigate(page)
    })
  const liveProjects = useMemo(() => taskProjects.filter(p => p.status !== 'archived'), [taskProjects])
  const sortedLiveProjects = useMemo(() => liveProjects.filter(p=>!p.isSystem).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))), [liveProjects])
  const activeProject = workProjects.find(p => p.id === activeProjectId) || workProjects[0]
  const selected = selectedTask ? (() => {
    const p = projects.find(x => x.id === selectedTask.projectId)
    const s = p?.stages.find(x => x.id === selectedTask.stageId)
    const t = s?.tasks.find(x => x.id === selectedTask.taskId)
    return p && s && t ? { project: p, stage: s, task: t } : null
  })() : null
  const selectedCheckin = selected?.task.checkinId
    ? planMeta.checkinTasks.find(item => item.id === selected.task.checkinId) ?? null
    : null
  const selectedCheckinTodayCount = selectedCheckin
    ? planMeta.checkinRecords.filter(record => record.taskId === selectedCheckin.id && record.date === today).length
    : 0

  useEffect(() => {
    let timer: number | undefined
    const schedule = () => {
      setToday(localDateString())
      const now = new Date()
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = window.setTimeout(schedule, Math.max(1000, next.getTime() - now.getTime() + 500))
    }
    const syncToday = () => { if (document.visibilityState === 'visible') setToday(localDateString()) }
    schedule()
    document.addEventListener('visibilitychange', syncToday)
    return () => {
      if (timer) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', syncToday)
    }
  }, [])

  useEffect(() => {
    if (!startupReady) return
    if (supabase && cloudUserId && cloudLoadStatus !== 'ready') return
    updateProjects(prev => prev)
  }, [projects, today, startupReady, cloudUserId, cloudLoadStatus])

  useEffect(() => {
    const last = readLastBackupDate()
    const dismissed = readBackupReminderDismissed()
    let firstSeen = readFirstSeenDate()
    if (!firstSeen) {
      firstSeen = today
      markFirstSeenDate(today)
    }
    const show = shouldShowBackupReminder(last, today, dismissed, BACKUP_REMINDER_DAYS, firstSeen)
    setBackupReminder(show ? { days: backupDaysSince(last || firstSeen, today) } : null)
  }, [today])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
    const frame = window.requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('.welcome-row h1, .page-heading h1, .project-title-row h1')
      if (heading) {
        heading.tabIndex = -1
        heading.focus({ preventScroll: true })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [page])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('planflow-timer-v1')
    channel.onmessage = event => handleTimerBroadcast(event.data as TimerBroadcast)
    timerChannelRef.current = channel
    return () => {
      channel.close()
      if (timerChannelRef.current === channel) timerChannelRef.current = null
    }
  }, [])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('planflow-pomodoro-v1')
    channel.onmessage = event => handlePomodoroBroadcast(event.data as PomodoroBroadcast)
    pomodoroChannelRef.current = channel
    return () => {
      channel.close()
      if (pomodoroChannelRef.current === channel) pomodoroChannelRef.current = null
    }
  }, [])

  useEffect(() => {
    const key = templateDraftKeyForUser()
    if (templateDraftLoadedRef.current === key) return
    templateDraftLoadedRef.current = key
    if (templateDraft) return
    const saved = readTemplateDraft(userRef.current.id)
    if (saved) {
      setTemplateDraft(saved)
      setPage('templates')
      notify('已恢复上次未保存的模板草稿')
    }
  }, [userEmail, templateDraft])

  useEffect(() => {
    if (!templateDraft) return
    writeTemplateDraft(userRef.current.id, templateDraft)
  }, [templateDraft, userEmail])

  useEffect(() => {
    if (!templateDraft) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (templateContentEqual(templateDraft.source, templateDraft.draft)) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [templateDraft])

  useEffect(() => {
    if (workProjects.length === 0) {
      if (activeProjectId !== '') setActiveProjectId('')
      return
    }
    if (!workProjects.some(project => project.id === activeProjectId)) {
      setActiveProjectId(workProjects[0].id)
    }
    const stageIds = new Set(workProjects.flatMap(project => project.stages.map(stage => stage.id)))
    setExpandedStages(previous => {
      const next = previous.filter(id => stageIds.has(id))
      return next.length === previous.length ? previous : next
    })
  }, [workProjects, activeProjectId])

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
  }, [])

  useEffect(() => {
    const onOnline = () => {
      setOffline(false)
      realtimeRetryCountRef.current = 0
      realtimeErrorNotifiedRef.current = false
      cloudReadRetryCountRef.current = 0
      cloudReadRetryExhaustedRef.current = false
      ensureRealtime('online')
      void retryPendingPushRevoke()
      void recoverPushSubscription()
      void resumeSync('online')
    }
    const onOffline = () => setOffline(true)
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      realtimeRetryCountRef.current = 0
      realtimeErrorNotifiedRef.current = false
      cloudReadRetryCountRef.current = 0
      cloudReadRetryExhaustedRef.current = false
      ensureRealtime('visible')
      void retryPendingPushRevoke()
      void recoverPushSubscription()
      void resumeSync('visible')
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (!event.key) return
      const userId = userRef.current.id
      if (!userId) {
        if (event.key === PROJECTS_STORAGE_KEY) handleLocalStorageEvent(event.newValue)
        return
      }
      if (event.key === CLOUD_DRAFT_PREFIX + userId) {
        handleDraftStorageEvent(event.newValue)
      } else if (event.key === CLOUD_ACK_PREFIX + userId) {
        handleAckStorageEvent(event.newValue)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    const showUpdate = () => setSwUpdateReady(true)
    window.addEventListener('planflow:sw-update', showUpdate)
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then(registration => {
        if (registration?.waiting) setSwUpdateReady(true)
      }).catch(() => undefined)
    }
    return () => window.removeEventListener('planflow:sw-update', showUpdate)
  }, [])

  useEffect(() => {
    clearLegacyLocalCleanupLog()
    const cleaned = stripLegacyCleanupLogs(projectsRef.current)
    if (cleaned.changed) updateProjects(() => cleaned.projects)
  }, [projects])

  useEffect(() => {
    if (!initialLoad.legacyCleanup) return
    saveProjects(projectsRef.current)
  }, [])

  useEffect(() => {
    if (cloudLoadStatus !== 'ready' || !legacyCloudCleanupPendingRef.current) return
    legacyCloudCleanupPendingRef.current = false
    queueCloudSave(projectsRef.current, cloudBaseVersionRef.current, { bumpRev: false, delay: 0 })
  }, [cloudLoadStatus, projects])

  useEffect(() => {
    if (startupHandledRef.current) return
    startupHandledRef.current = true
    const { raw, report, parseError, projects: repaired } = initialLoad
    if (!raw || (!parseError && !report?.changed)) return
    const backupKey = saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)
    if (parseError) {
      if (!backupKey) {
        localWriteBlockedRef.current = true
        setLocalStatus('error')
      }
      notify(backupKey
        ? '本地数据无法解析，已载入示例数据；原始数据已备份'
        : '本地数据无法解析；备份失败，已暂停本地保存。请清理浏览器存储后点击同步状态重试')
      return
    }
    if (!report?.changed) return
    if (!backupKey) {
      localWriteBlockedRef.current = true
      setLocalStatus('error')
      notify('检测到需要修复的本地数据，但备份失败，已暂停本地保存')
      return
    }
    const result = saveProjects(repaired)
    if (result.ok) {
      localSnapshotRef.current = JSON.stringify(repaired)
      setLocalStatus('saved')
      notify(`本地数据已修复（补全 ${report.repaired} 处，忽略 ${report.dropped} 条），原始数据已备份`)
    } else {
      notify('本地数据已修复，但写回失败，请导出备份')
    }
  }, [initialLoad])

  useEffect(() => {
    const payload = JSON.stringify(projects)
    if (lastObservedRef.current === null) { lastObservedRef.current = payload; return }
    if (lastObservedRef.current === payload) return
    lastObservedRef.current = payload

    if (supabase && userRef.current.id) {
      cloudPendingRef.current = { rev: revRef.current, payload }
      if (cloudRepairPendingRef.current) {
        cloudRepairPendingRef.current = false
        setCloudRepairPending(false)
      }
      if (savePausedRef.current) { setCloudStatus('idle'); return }
      if (cloudLoadStatusRef.current !== 'ready') { setCloudStatus('idle'); return }
      if (cloudRetryExhaustedRef.current) { setCloudStatus('error'); return }
      setCloudStatus('saving')
      scheduleCloudFlush(500)
      return
    }

    if (localTabConflictRef.current) {
      setLocalStatus('idle')
      return
    }

    if (localWriteBlockedRef.current) {
      setLocalStatus('error')
      if (!localErrorNotifiedRef.current) {
        localErrorNotifiedRef.current = true
        notify('原始数据尚未备份，已暂停本地保存；请点击同步状态重试备份')
      }
      return
    }

    const result = saveProjects(projects)
    if (result.ok) {
      localSnapshotRef.current = payload
      localErrorNotifiedRef.current = false
      setLocalStatus('saved')
    } else {
      setLocalStatus('error')
      if (!localErrorNotifiedRef.current) {
        localErrorNotifiedRef.current = true
        notify(`本地保存失败：${result.error || '浏览器存储不可用'}`)
      }
    }
  }, [projects])

  useEffect(() => {
    if (!supabase) return
    let disposed = false
    const applySession = (
      session: { user?: { id: string; email?: string | null } } | null,
      event: string,
      seq: number,
    ) => {
      if (disposed || seq !== authSeqRef.current) return
      setSessionResolved(true)
      const id = session?.user?.id ?? null
      const email = session?.user?.email ?? null
      const previousId = userRef.current.id
      if (id === previousId) {
        setUserEmail(email)
        setCloudUserId(id)
        if (!id) {
          setStartupReady(true)
        } else {
          ensureRealtime(event === 'TOKEN_REFRESHED' ? 'token-refreshed' : 'auth')
          if (event === 'TOKEN_REFRESHED') void resumeSync('token-refreshed')
        }
        return
      }
      const switchedAccount = isDirectAccountSwitch(previousId, id)
      const interactive = isInteractiveInitialLogin(previousId, id, event)
      epochRef.current += 1
      resetSyncState()
      localTabConflictRef.current = false
      setLocalTabConflict(null)
      allowLocalConflictRef.current = interactive
      if (!id || (previousId !== null && previousId !== id)) revRef.current = 0
      if(userRef.current.id!==id){setLastInsert(null);setCaptureOpen(false)}
      userRef.current = { id, email }
      setUserEmail(email)
      setCloudUserId(id)
      if (!id) {
        applyDemoOnLogout()
        setStartupReady(true)
        return
      }
      if (switchedAccount) {
        // A direct account switch must never leave the previous account's
        // projects in memory while the new account has no cloud document.
        applyDemoOnLogout()
        setSelectedTask(null)
      }
      // Only the initial boot and a direct account switch use the startup gate.
      // An interactive first login keeps the existing UI visible so in-flight
      // load/conflict behavior (and its regression tests) are unchanged.
      if (event === 'INITIAL_SESSION' || switchedAccount) setStartupReady(false)
      cloudLoadStatusRef.current = 'loading'
      setCloudLoadStatus('loading')
      const loadEpoch = epochRef.current
      void loadCloud(id, loadEpoch, interactive).catch(error => {
        if (epochRef.current !== loadEpoch) return
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        setStartupReady(true)
        notify(`云端加载失败：${error instanceof Error ? error.message : String(error)}`)
      })
    }
    const initialSeq = ++authSeqRef.current
    supabase.auth.getSession()
      .then(({ data }) => applySession(data.session, 'INITIAL_SESSION', initialSeq))
      .catch(() => {
        if (initialSeq !== authSeqRef.current) return
        setStartupReady(true)
        notify('账号状态检查失败，已显示本地数据')
      })
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      // A transient null INITIAL_SESSION must not invalidate getSession().
      if (event === 'INITIAL_SESSION' && !session) return
      const seq = ++authSeqRef.current
      applySession(session, event, seq)
    })
    return () => { disposed = true; listener.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    startupReadyRef.current = startupReady
  }, [startupReady])

  // Auth must not hold the startup screen forever if session restoration hangs.
  useEffect(() => {
    if (!supabase || startupReady || userEmail) return
    const timer = window.setTimeout(() => {
      if (startupReadyRef.current || userRef.current.id) return
      setStartupReady(true)
      notify('账号状态检查超时，已显示本地数据')
    }, AUTH_STARTUP_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [supabase, startupReady, userEmail])

  // Release the startup screen once the first cloud load reaches a terminal
  // state. Local-source, remote-conflict and tab-conflict dialogs must remain
  // visible instead of being hidden behind the startup screen.
  useEffect(() => {
    if (!supabase || startupReady) return
    if (!userEmail) return
    if (cloudLoadStatus === 'loading' && !localSourceConflict && !conflict && !tabConflict) return
    setStartupReady(true)
  }, [supabase, startupReady, userEmail, cloudLoadStatus, localSourceConflict, conflict, tabConflict])

  useEffect(() => {
    if (!supabase || !cloudUserId) {
      disposeRealtime('no-user', false)
      return
    }
    ensureRealtime('session')
    return () => disposeRealtime('user-change')
  }, [cloudUserId])

  function applyDraftWriteResult(result: ReturnType<typeof writeDraft>, draft: CloudDraft) {
    if (result.ok && result.draft) {
      draftRef.current = result.draft
      draftStampRef.current = result.draft.stamp
      draftErrorNotifiedRef.current = false
      setDraftPending(true)
      setLocalStatus('saved')
      return
    }
    if (result.conflict) {
      const emergency = writeEmergencyDraft(draft)
      draftRef.current = emergency.draft ?? draft
      savePausedRef.current = true
      setTabConflict({ other: result.conflict, localProjects: draft.projects })
      setTabConflictOpen(true)
      setTabConflictConfirm(false)
      setDraftPending(true)
      if (emergency.ok) {
        setLocalStatus('saved')
        notify('检测到另一标签页的草稿修改，已保存本标签页副本，请选择保留方式')
      } else {
        setLocalStatus('error')
        notify('草稿冲突且本标签页副本保存失败，当前修改仅存在内存中')
      }
      return
    }
    setLocalStatus('error')
    if (!draftErrorNotifiedRef.current) {
      draftErrorNotifiedRef.current = true
      notify(`本地草稿保存失败：${result.error || '浏览器存储不可用'}`)
    }
  }

  function persistLocalDraft(next: Project[], rev: number) {
    const userId = userRef.current.id
    if (!userId) return
    const draft: CloudDraft = {
      schemaVersion: 1,
      userId,
      baseVersion: cloudBaseVersionRef.current,
      localRev: rev,
      savedAt: '',
      writerTabId: tabIdRef.current,
      stamp: '',
      projects: next,
    }
    applyDraftWriteResult(writeDraft(draft, draftStampRef.current), draft)
  }

  function persistAck(version: number, updatedAt: string | null, acked: Project[]) {
    const userId = userRef.current.id
    if (!userId) return
    cloudBaseVersionRef.current = version
    cloudAckProjectsRef.current = acked
    cloudAckUpdatedAtRef.current = updatedAt
    const result = writeAck({ schemaVersion: 1, userId, version, updatedAt, projects: acked })
    if (!result.ok) {
      notify('云端确认快照写入失败，刷新后可能无法判断本地草稿的新旧')
      return
    }
    if (result.ack && result.ack.version > version) {
      setRemoteUpdateAvailable(true)
      void resumeSync('ack')
    }
  }

  function clearSyncedDraft(acked: Project[]) {
    const userId = userRef.current.id
    if (!userId) return
    const draft = draftRef.current ?? readDraft(userId).draft
    if (draft && valuesEqual(draft.projects, acked) && clearDraft(userId, draft.stamp)) {
      draftRef.current = null
      draftStampRef.current = null
      setDraftPending(false)
      setLocalStatus('saved')
    }
    const emergency = readEmergencyDraft(userId, tabIdRef.current).draft
    if (emergency && valuesEqual(emergency.projects, acked)) {
      try {
        getStorage()?.removeItem(`${CLOUD_EMERGENCY_PREFIX}${userId}:${tabIdRef.current}`)
      } catch {
        // ignore
      }
    }
  }

  function discardLocalCloudDrafts() {
    const userId = userRef.current.id
    if (!userId) return
    clearDraft(userId)
    try {
      getStorage()?.removeItem(`${CLOUD_EMERGENCY_PREFIX}${userId}:${tabIdRef.current}`)
    } catch {
      // ignore
    }
    draftRef.current = null
    draftStampRef.current = null
    setDraftPending(false)
  }

  function updateDraftBase(baseVersion: number) {
    const userId = userRef.current.id
    if (!userId) return
    if (!draftRef.current && !cloudPendingRef.current) return
    const draft: CloudDraft = {
      schemaVersion: 1,
      userId,
      baseVersion,
      localRev: revRef.current,
      savedAt: '',
      writerTabId: tabIdRef.current,
      stamp: '',
      projects: projectsRef.current,
    }
    applyDraftWriteResult(writeDraft(draft, draftStampRef.current), draft)
  }

  function applyLocalProjects(
    next: Project[],
    options: { baseVersion?: number; bumpRev?: boolean; writeDraft?: boolean; status?: 'saved' | 'pending' } = {},
  ) {
    if (options.bumpRev !== false) revRef.current += 1
    if (options.baseVersion !== undefined) cloudBaseVersionRef.current = options.baseVersion
    const payload = JSON.stringify(next)
    lastObservedRef.current = payload
    projectsRef.current = next
    if (options.writeDraft !== false) persistLocalDraft(next, revRef.current)
    setProjects(next)
    setDraftPending(true)
    if (options.status === 'saved') setLocalStatus('saved')
  }

  function queueCloudSave(next: Project[], baseVersion: number, options: { bumpRev?: boolean; delay?: number } = {}) {
    if (!supabase || !userRef.current.id) return
    if (options.bumpRev !== false) revRef.current += 1
    cloudBaseVersionRef.current = baseVersion
    cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(next) }
    if (cloudAckedRevRef.current >= revRef.current) cloudAckedRevRef.current = revRef.current - 1
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    setCloudRepairPending(false)
    savePausedRef.current = false
    setCloudStatus('saving')
    setDraftPending(true)
    scheduleCloudFlush(options.delay ?? 0)
  }

  function resetSyncState() {
    if (cloudDebounceRef.current) window.clearTimeout(cloudDebounceRef.current)
    if (cloudRetryTimerRef.current) window.clearTimeout(cloudRetryTimerRef.current)
    if (cloudReadRetryTimerRef.current) window.clearTimeout(cloudReadRetryTimerRef.current)
    cloudDebounceRef.current = null
    cloudRetryTimerRef.current = null
    cloudReadRetryTimerRef.current = null
    cloudWriteAttemptRef.current?.controller.abort()
    cloudWriteAttemptRef.current = null
    cloudWriteAttemptSeqRef.current += 1
    cloudNeedsReconcileRef.current = false
    cloudPendingRef.current = null
    cloudAckedRevRef.current = 0
    cloudBaseVersionRef.current = 0
    cloudAckProjectsRef.current = null
    cloudAckUpdatedAtRef.current = null
    cloudSnapshotRef.current = null
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudReadRetryCountRef.current = 0
    cloudReadRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    cloudLoadStatusRef.current = 'idle'
    cloudLoadEpochRef.current = 0
    allowLocalConflictRef.current = false
    draftRef.current = null
    draftStampRef.current = null
    savePausedRef.current = false
    remotePendingRef.current = null
    resyncAttemptRef.current += 1
    resyncRef.current = false
    pendingLoadRef.current = null
    setCloudStatus('idle')
    setCloudLoadStatus('idle')
    setCloudRepairPending(false)
    setDraftPending(false)
    setRemoteUpdateAvailable(false)
    setConflict(null)
    setConflictOpen(false)
    setConflictConfirm(false)
    setTabConflict(null)
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    setLocalSourceConflict(null)
    setLocalSourceOpen(false)
  }

  function acceptAcknowledgedRemote(version: number, updatedAt: string | null, remote: Project[]) {
    const sameAsLocal = valuesEqual(remote, projectsRef.current)
    persistAck(version, updatedAt, remote)
    clearSyncedDraft(remote)
    setRemoteUpdateAvailable(false)
    if (sameAsLocal) {
      cloudPendingRef.current = null
      cloudAckedRevRef.current = Math.max(cloudAckedRevRef.current, revRef.current)
      setDraftPending(false)
      setCloudStatus('saved')
      return
    }
    if (cloudPendingRef.current) scheduleCloudFlush(0)
    else setCloudStatus('saved')
  }

  function applyCloudSnapshot(next: Project[], version: number, updatedAt: string | null) {
    const payload = JSON.stringify(next)
    lastObservedRef.current = payload
    projectsRef.current = next
    cloudBaseVersionRef.current = version
    cloudAckProjectsRef.current = next
    cloudAckUpdatedAtRef.current = updatedAt
    cloudSnapshotRef.current = payload
    cloudPendingRef.current = null
    cloudAckedRevRef.current = Math.max(cloudAckedRevRef.current, revRef.current)
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    setCloudRepairPending(false)
    savePausedRef.current = false
    remotePendingRef.current = null
    setRemoteUpdateAvailable(false)
    persistAck(version, updatedAt, next)
    clearSyncedDraft(next)
    setDraftPending(false)
    setCloudStatus('saved')
    setLocalStatus('saved')
    setProjects(next)
  }

  function applyRepairedCloud(next: Project[], rawPayload: string, version: number, updatedAt: string | null) {
    const userId = userRef.current.id
    if (!userId) return
    const payload = JSON.stringify(next)
    lastObservedRef.current = payload
    projectsRef.current = next
    cloudBaseVersionRef.current = version
    cloudAckProjectsRef.current = next
    cloudAckUpdatedAtRef.current = updatedAt
    cloudSnapshotRef.current = rawPayload
    cloudPendingRef.current = null
    cloudAckedRevRef.current = revRef.current - 1
    cloudRepairPendingRef.current = true
    setCloudRepairPending(true)
    savePausedRef.current = false
    persistAck(version, updatedAt, next)
    const draft: CloudDraft = {
      schemaVersion: 1,
      userId,
      baseVersion: version,
      localRev: revRef.current,
      savedAt: '',
      writerTabId: tabIdRef.current,
      stamp: '',
      projects: next,
    }
    applyDraftWriteResult(writeDraft(draft, draftStampRef.current), draft)
    setCloudStatus('idle')
    setLocalStatus('saved')
    setProjects(next)
  }

  function applyDemoOnLogout() {
    const demo = cloneDemo()
    lastObservedRef.current = JSON.stringify(demo)
    projectsRef.current = demo
    setProjects(demo)
    setLocalStatus('idle')
  }

  function isCloudDirty() {
    if (cloudPendingRef.current) return true
    if (cloudRepairPendingRef.current) return true
    const ack = cloudAckProjectsRef.current
    if (!ack) return isMeaningfulProjects(projectsRef.current)
    return !valuesEqual(projectsRef.current, ack)
  }

  function hasUnsyncedCloudContent() {
    return isCloudDirty()
  }

  function scheduleCloudFlush(delay: number) {
    if (cloudDebounceRef.current) window.clearTimeout(cloudDebounceRef.current)
    cloudDebounceRef.current = window.setTimeout(() => {
      cloudDebounceRef.current = null
      void flushCloud()
    }, delay)
  }

  function isMigrationError(error: unknown): boolean {
    const record = error as { code?: unknown; message?: unknown } | null
    const code = typeof record?.code === 'string' ? record.code : ''
    const message = String(record?.message ?? error ?? '')
    return code === 'PGRST202' || code === '42703' || code === 'PGRST204'
      || /could not find the function|save_user_projects|column .*version.* does not exist/i.test(message)
  }

  function isAbortError(error: unknown): boolean {
    return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
  }

  function scheduleReadRetry(error?: unknown) {
    if (!supabase || !userRef.current.id) return
    const message = error instanceof Error
      ? error.message
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message)
        : '读取失败'
    if (cloudReadRetryCountRef.current >= MAX_READ_RETRIES) {
      cloudReadRetryExhaustedRef.current = true
      setCloudStatus('error')
      notify(`云端同步读取失败，已停止自动重试：${message}。请点击同步状态手动重试`)
      logSync('error', 'cloud-read-retry-exhausted', { message, attempts: cloudReadRetryCountRef.current })
      return
    }
    const delay = READ_RETRY_DELAYS[Math.min(cloudReadRetryCountRef.current, READ_RETRY_DELAYS.length - 1)]
    cloudReadRetryCountRef.current += 1
    if (cloudReadRetryTimerRef.current !== null) window.clearTimeout(cloudReadRetryTimerRef.current)
    cloudReadRetryTimerRef.current = window.setTimeout(() => {
      cloudReadRetryTimerRef.current = null
      logSync('info', 'cloud-read-retry', { delay, attempt: cloudReadRetryCountRef.current })
      void resumeSync('read-retry')
    }, delay)
    logSync('warn', 'cloud-read-retry-scheduled', { message, delay, attempt: cloudReadRetryCountRef.current })
  }

  async function flushCloud() {
    if (!supabase) return
    if (cloudNeedsReconcileRef.current) { void resumeSync('save-timeout'); return }
    if (cloudWriteAttemptRef.current) return
    if (savePausedRef.current) return
    if (cloudLoadStatusRef.current !== 'ready') return
    if (!userRef.current.id) return
    if (cloudRetryExhaustedRef.current) return
    const pending = cloudPendingRef.current
    if (!pending) return
    if (pending.rev <= cloudAckedRevRef.current) {
      cloudPendingRef.current = null
      setCloudStatus('saved')
      return
    }
    const epoch = epochRef.current
    const baseVersion = cloudBaseVersionRef.current
    const attempt: CloudWriteAttempt = {
      id: ++cloudWriteAttemptSeqRef.current,
      epoch,
      rev: pending.rev,
      baseVersion,
      controller: new AbortController(),
      timedOut: false,
    }
    cloudWriteAttemptRef.current = attempt
    setCloudStatus('saving')
    logSync('info', 'cloud-save-start', {
      attempt: attempt.id,
      epoch,
      rev: pending.rev,
      baseVersion,
    })
    let saved = false
    const timeoutId = window.setTimeout(() => {
      if (cloudWriteAttemptRef.current?.id !== attempt.id) return
      attempt.timedOut = true
      cloudWriteAttemptRef.current = null
      cloudNeedsReconcileRef.current = true
      attempt.controller.abort()
      setCloudStatus('error')
      logSync('error', 'cloud-save-timeout', {
        attempt: attempt.id,
        epoch,
        rev: pending.rev,
        baseVersion,
      })
      void resumeSync('save-timeout')
    }, SYNC_WRITE_TIMEOUT_MS)
    try {
      const saveRequest = supabase.rpc('save_user_projects', {
        p_projects: JSON.parse(pending.payload) as Project[],
        p_base_version: baseVersion,
      }) as unknown as {
        abortSignal(signal: AbortSignal): PromiseLike<{
          data: { saved?: unknown; projects?: unknown; version?: unknown; updated_at?: unknown } | null
          error: { message?: string } | null
        }>
      }
      const { data, error } = await saveRequest.abortSignal(attempt.controller.signal)
      if (attempt.timedOut || cloudWriteAttemptRef.current?.id !== attempt.id || epoch !== epochRef.current) return
      if (error) throw error
      const result = data as { saved?: unknown; projects?: unknown; version?: unknown; updated_at?: unknown } | null
      if (!result || typeof result.saved !== 'boolean' || typeof result.version !== 'number' || !Array.isArray(result.projects)) {
        throw new Error('云端保存返回格式异常')
      }
      const updatedAt = typeof result.updated_at === 'string' ? result.updated_at : null
      const normalized = normalizeProjects(result.projects)
      if (normalized.report.changed) {
        saveRawBackup(JSON.stringify(result.projects), CORRUPT_BACKUP_PREFIX)
      }
      const remote = normalized.projects
      if (result.saved) {
        saved = true
        cloudAckedRevRef.current = Math.max(cloudAckedRevRef.current, pending.rev)
        cloudSnapshotRef.current = pending.payload
        cloudBaseVersionRef.current = result.version
        cloudAckProjectsRef.current = remote
        cloudAckUpdatedAtRef.current = updatedAt
        cloudRetryCountRef.current = 0
        cloudRetryExhaustedRef.current = false
        cloudRepairPendingRef.current = false
        setCloudRepairPending(false)
        persistAck(result.version, updatedAt, remote)
        if (cloudPendingRef.current?.rev === pending.rev) cloudPendingRef.current = null
        const currentPayload = JSON.stringify(projectsRef.current)
        if (!cloudPendingRef.current && currentPayload === pending.payload) {
          clearSyncedDraft(remote)
          setDraftPending(false)
          setCloudStatus('saved')
        } else {
          updateDraftBase(result.version)
          setDraftPending(true)
          setCloudStatus('saving')
        }
        logSync('info', 'cloud-save-ok', {
          attempt: attempt.id,
          epoch,
          rev: pending.rev,
          version: result.version,
        })
        return
      }
      logSync('info', 'cloud-save-cas-false', {
        attempt: attempt.id,
        epoch,
        rev: pending.rev,
        version: result.version,
      })
      pendingConflictFromRemote({
        reason: 'save',
        base: cloudAckProjectsRef.current,
        local: projectsRef.current,
        remote,
        remoteVersion: result.version,
        updatedAt,
        remoteRaw: JSON.stringify(result.projects),
        repaired: normalized.report.changed,
        remoteLabel: '云端',
      })
    } catch (error) {
      if (attempt.id !== cloudWriteAttemptRef.current?.id || epoch !== epochRef.current) return
      if (attempt.timedOut || isAbortError(error)) {
        cloudNeedsReconcileRef.current = true
        setCloudStatus('error')
        logSync('error', 'cloud-save-aborted', {
          attempt: attempt.id,
          epoch,
          rev: pending.rev,
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }
      logSync('warn', 'cloud-save-error', {
        attempt: attempt.id,
        epoch,
        rev: pending.rev,
        error: error instanceof Error ? error.message : String(error),
      })
      if (isMigrationError(error)) {
        cloudRetryExhaustedRef.current = true
        setCloudStatus('error')
        notify('云端同步尚未就绪：请先在 Supabase 执行第二阶段迁移（version + save_user_projects）')
        return
      }
      setCloudStatus('error')
      scheduleCloudRetry(error)
    } finally {
      window.clearTimeout(timeoutId)
      if (cloudWriteAttemptRef.current?.id === attempt.id) {
        cloudWriteAttemptRef.current = null
      }
      if (saved && epoch === epochRef.current && cloudPendingRef.current && cloudAckedRevRef.current < revRef.current) {
        scheduleCloudFlush(0)
      }
    }
  }

  function scheduleCloudRetry(error?: unknown) {
    cloudRetryCountRef.current += 1
    const message = error instanceof Error
      ? error.message
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message)
        : '网络或权限错误'
    if (cloudRetryCountRef.current > MAX_CLOUD_RETRIES) {
      cloudRetryExhaustedRef.current = true
      setCloudStatus('error')
      notify(`云端同步失败，已停止自动重试：${message}。请点击同步状态手动重试`)
      return
    }
    const delay = CLOUD_RETRY_DELAYS[cloudRetryCountRef.current - 1] ?? 30000
    if (cloudRetryTimerRef.current) window.clearTimeout(cloudRetryTimerRef.current)
    cloudRetryTimerRef.current = window.setTimeout(() => {
      cloudRetryTimerRef.current = null
      void flushCloud()
    }, delay)
    notify(`云端同步失败：${message}，${Math.round(delay / 1000)} 秒后重试`)
  }

  function retryLocalSave() {
    if (localWriteBlockedRef.current) {
      const raw = readRawProjects()
      if (raw) {
        const backupKey = saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)
        if (!backupKey) { notify('原始数据备份失败，仍暂停本地保存'); return }
      }
      localWriteBlockedRef.current = false
    }
    const payload = JSON.stringify(projects)
    if (localSnapshotRef.current === payload) { setLocalStatus('saved'); return }
    const result = saveProjects(projects)
    if (result.ok) {
      localSnapshotRef.current = payload
      localErrorNotifiedRef.current = false
      setLocalStatus('saved')
      notify('本地数据已保存')
    } else {
      setLocalStatus('error')
      notify(`本地保存失败：${result.error || '浏览器存储不可用'}`)
    }
  }

  function manualRetryCloud() {
    if (cloudLoadStatusRef.current === 'error' && userRef.current.id) {
      setCloudStatus('idle')
      void loadCloud(userRef.current.id, epochRef.current, allowLocalConflictRef.current)
      return
    }
    if (conflict) { setConflictOpen(true); return }
    if (tabConflict) { setTabConflictOpen(true); return }
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudReadRetryCountRef.current = 0
    cloudReadRetryExhaustedRef.current = false
    if (cloudReadRetryTimerRef.current !== null) {
      window.clearTimeout(cloudReadRetryTimerRef.current)
      cloudReadRetryTimerRef.current = null
    }
    realtimeRetryCountRef.current = 0
    realtimeErrorNotifiedRef.current = false
    ensureRealtime('manual')
    savePausedRef.current = false
    if (cloudRetryTimerRef.current) {
      window.clearTimeout(cloudRetryTimerRef.current)
      cloudRetryTimerRef.current = null
    }
    if (cloudNeedsReconcileRef.current) {
      setCloudStatus('idle')
      void resumeSync('manual')
      return
    }
    if (cloudWriteAttemptRef.current) {
      setCloudStatus('saving')
      return
    }
    if (!cloudPendingRef.current && isCloudDirty()) {
      cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(projectsRef.current) }
    }
    if (cloudPendingRef.current) {
      setCloudStatus('saving')
      void flushCloud()
    } else if (cloudLoadStatusRef.current === 'ready') {
      void resumeSync('manual')
    }
  }

  function uploadRepairedCloud() {
    if (!supabase || !userRef.current.id) return
    cloudRepairPendingRef.current = false
    setCloudRepairPending(false)
    if (cloudAckedRevRef.current >= revRef.current) cloudAckedRevRef.current = revRef.current - 1
    cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(projects) }
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    savePausedRef.current = false
    setCloudStatus('saving')
    scheduleCloudFlush(0)
  }

  function handleSyncRetry() {
    if (!supabase || !userRef.current.id) { retryLocalSave(); return }
    if (realtimeStatusRef.current === 'error' || realtimeStatusRef.current === 'closed') {
      realtimeRetryCountRef.current = 0
      realtimeErrorNotifiedRef.current = false
      ensureRealtime('manual')
    }
    if (conflict) { setConflictOpen(true); return }
    if (tabConflict) { setTabConflictOpen(true); return }
    if (localSourceConflict) { setLocalSourceOpen(true); return }
    if (cloudLoadStatusRef.current === 'conflict') {
      if (userRef.current.id) void loadCloud(userRef.current.id, epochRef.current, allowLocalConflictRef.current)
      return
    }
    if (remoteUpdateAvailable) { void resumeSync('manual'); return }
    if (cloudRepairPendingRef.current && cloudLoadStatusRef.current === 'ready') { uploadRepairedCloud(); return }
    manualRetryCloud()
  }

  function pendingConflictFromRemote(args: {
    reason: ConflictReason
    base: Project[] | null
    local: Project[]
    remote: Project[]
    remoteVersion: number
    updatedAt: string | null
    remoteRaw: string | null
    repaired: boolean
    remoteLabel: string
    otherDraft?: CloudDraft | null
  }) {
    const merge = mergeProjectDocuments(args.base, args.local, args.remote, undefined, true)
    const canAutoMerge = args.reason !== 'load' && args.reason !== 'tab' && merge.conflicts.length === 0
    if (canAutoMerge) {
      const mergedEqualsRemote = sameProjectDocument(merge.merged, args.remote)
      const mergedEqualsStableBase = args.base !== null
        && sameProjectDocument(merge.merged, args.base)
        && sameProjectDocument(args.remote, args.base)
      const noOp = mergedEqualsRemote || mergedEqualsStableBase
      persistAck(args.remoteVersion, args.updatedAt, args.remote)
      if (noOp) {
        applyCloudSnapshot(args.remote, args.remoteVersion, args.updatedAt)
      } else {
        applyLocalProjects(merge.merged, { baseVersion: args.remoteVersion, bumpRev: true, writeDraft: true, status: 'saved' })
      }
      savePausedRef.current = false
      setRemoteUpdateAvailable(false)
      if (!noOp) queueCloudSave(merge.merged, args.remoteVersion, { bumpRev: false })
      const mergeNotes = [
        merge.metaCopies ? `${merge.metaCopies} 条复盘/打卡冲突副本` : '',
        merge.timerConflicts ? `${merge.timerConflicts} 段并发计时记录` : '',
      ].filter(Boolean)
      notify(noOp
        ? '已自动合并云端更新，结果无变化，未产生上传'
        : mergeNotes.length ? `已自动合并云端更新，并保留 ${mergeNotes.join('、')}` : '已自动合并云端更新')
      return
    }
    savePausedRef.current = true
    setConflict({
      reason: args.reason,
      base: args.base,
      local: args.local,
      remote: args.remote,
      remoteVersion: args.remoteVersion,
      remoteUpdatedAt: args.updatedAt,
      remoteRaw: args.remoteRaw,
      repaired: args.repaired,
      remoteLabel: args.remoteLabel,
      conflicts: merge.conflicts,
      otherDraft: args.otherDraft ?? null,
    })
    setConflictOpen(true)
    setConflictConfirm(false)
    setCloudStatus('idle')
    setRemoteUpdateAvailable(false)
    notify(args.reason === 'tab' ? '检测到另一标签页的修改，请选择保留方式' : '检测到云端数据变化，需要合并或选择')
  }

  function readLocalSources(userId: string, allowLocalConflict: boolean, ack: CloudAck | null): LocalSource[] {
    const shared = readDraft(userId)
    const emergency = readEmergencyDraft(userId, tabIdRef.current)
    if (shared.corrupt || emergency.corrupt) {
      notify('检测到损坏的本地云端草稿，原始草稿已备份')
    }
    const sources: LocalSource[] = []
    const add = (source: LocalSource) => {
      // A pristine demo document is not user data and must never be uploaded or
      // merged into an account. Modified demo data remains meaningful.
      if (isPristineDemoProjects(source.projects)) return
      if (ack && valuesEqual(source.projects, ack.projects)) return
      if (sources.some(item => valuesEqual(item.projects, source.projects))) return
      sources.push(source)
    }
    if (shared.draft) add({ kind: 'draft', label: '账号草稿', projects: shared.draft.projects, draft: shared.draft })
    if (emergency.draft) add({ kind: 'emergency', label: '本标签页草稿', projects: emergency.draft.projects, draft: emergency.draft })
    if (allowLocalConflict && isMeaningfulProjects(projectsRef.current)) {
      add({ kind: 'main', label: '本地模式数据', projects: projectsRef.current })
    }
    return sources
  }

  function adoptDraftStamp(userId: string) {
    const current = readDraft(userId).draft
    draftStampRef.current = current?.stamp ?? null
  }

  function restoreLocalSource(source: LocalSource, ack: CloudAck | null) {
    const userId = userRef.current.id
    if (!userId) return
    adoptDraftStamp(userId)
    draftRef.current = source.draft ?? null
    const baseVersion = source.draft?.baseVersion ?? ack?.version ?? 0
    if (ack) {
      cloudAckProjectsRef.current = ack.projects
      cloudAckUpdatedAtRef.current = ack.updatedAt
    } else {
      cloudAckProjectsRef.current = null
      cloudAckUpdatedAtRef.current = null
    }
    applyLocalProjects(applyTombstonesToProjects(source.projects, ack ? getPlanMeta(ack.projects) : null), { baseVersion, bumpRev: true, writeDraft: true, status: 'saved' })
    setDraftPending(true)
  }

  async function continueCloudLoad(
    userId: string,
    epoch: number,
    initialCandidate: LocalSource | null,
    ack: CloudAck | null,
  ) {
    let candidate = initialCandidate
    if (!supabase) return
    cloudLoadEpochRef.current = epoch
    cloudLoadStatusRef.current = 'loading'
    setCloudLoadStatus('loading')
    const query = supabase
      .from('user_projects')
      .select('projects, version, updated_at')
      .eq('user_id', userId)
      .maybeSingle()
    let timeoutId: number | undefined
    const timeout = new Promise<CloudLoadQueryResult>(resolve => {
      timeoutId = window.setTimeout(
        () => resolve({ data: null, error: { message: '云端加载超时' } }),
        CLOUD_LOAD_TIMEOUT_MS,
      )
    })
    let result: CloudLoadQueryResult
    try {
      result = await Promise.race([query as unknown as Promise<CloudLoadQueryResult>, timeout])
    } catch (error) {
      result = { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
    }
    if (epoch !== epochRef.current) return
    const { data, error } = result
    if (error) {
      if (candidate) {
        restoreLocalSource(candidate, ack)
      } else if (ack) {
        // Offline reload: show the last acknowledged cloud snapshot instead of
        // stale main-key data or the demo project.
        applyCloudSnapshot(applyTombstonesToProjects(ack.projects), ack.version, ack.updatedAt)
      }
      cloudLoadStatusRef.current = 'error'
      setCloudLoadStatus('error')
      notify(candidate || ack
        ? `云端数据加载失败，已显示本地恢复数据：${error.message}`
        : `云端数据加载失败：${error.message}`)
      return
    }
    if (!data) {
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (candidate) {
        restoreLocalSource(candidate, ack)
        if (candidate.kind !== 'main') queueCloudSave(projectsRef.current, 0, { bumpRev: false, delay: 0 })
        else setCloudStatus('idle')
      } else if (isPristineDemoProjects(projectsRef.current)) {
        // An absent row has no ACK. Drop the preview before overdue tracking
        // or the first user edit can persist it as part of the account.
        const empty: Project[] = []
        lastObservedRef.current = JSON.stringify(empty)
        projectsRef.current = empty
        setProjects(empty)
        setCloudStatus('saved')
      }
      return
    }
    const row = data as { projects?: unknown; version?: unknown; updated_at?: unknown }
    if (typeof row.version !== 'number' || !Number.isFinite(row.version)) {
      if (candidate) restoreLocalSource(candidate, ack)
      cloudLoadStatusRef.current = 'error'
      setCloudLoadStatus('error')
      notify('云端数据缺少 version，请先执行第二阶段迁移')
      return
    }
    const version = row.version
    const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : null
    if (!Array.isArray(row.projects)) {
      const rawText = JSON.stringify(row.projects) ?? ''
      const backupKey = rawText ? saveRawBackup(rawText, CORRUPT_BACKUP_PREFIX) : 'empty'
      if (rawText && !backupKey) {
        if (candidate) restoreLocalSource(candidate, ack)
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据格式异常且备份失败，已暂停加载')
        return
      }
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (candidate) {
        restoreLocalSource(candidate, ack)
        queueCloudSave(projectsRef.current, version, { bumpRev: false, delay: 0 })
        notify('云端数据格式异常，原始数据已备份；已用本地数据继续')
      } else {
        notify('云端数据格式异常，已跳过加载；原始数据已备份')
      }
      return
    }
    const normalized = normalizeProjects(row.projects)
    if (JSON.stringify(row.projects).includes('"cleanupLogs"')) legacyCloudCleanupPendingRef.current = true
    if (row.projects.length > 0 && normalized.projects.length === 0) {
      const backupKey = saveRawBackup(JSON.stringify(row.projects), CORRUPT_BACKUP_PREFIX)
      if (!backupKey) {
        if (candidate) restoreLocalSource(candidate, ack)
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据无法识别且备份失败，已暂停加载')
        return
      }
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (candidate) {
        restoreLocalSource(candidate, ack)
        queueCloudSave(projectsRef.current, version, { bumpRev: false, delay: 0 })
        notify('云端数据无法识别，原始数据已备份；已用本地数据继续')
      } else {
        notify('云端数据无法识别，未应用；原始数据已备份')
      }
      return
    }
    if (normalized.report.changed) {
      const backupKey = saveRawBackup(JSON.stringify(row.projects), CORRUPT_BACKUP_PREFIX)
      if (!backupKey) {
        if (candidate) restoreLocalSource(candidate, ack)
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据需要修复但备份失败，已暂停加载')
        return
      }
      notify(`云端数据已修复（补全 ${normalized.report.repaired} 处，忽略 ${normalized.report.dropped} 条），原始数据已备份`)
    }
    const remote = normalized.projects
    if (!candidate) {
      const lateDraft = readDraft(userId).draft
      if (lateDraft && isMeaningfulProjects(lateDraft.projects)) {
        candidate = { kind: 'draft', label: '账号草稿', projects: lateDraft.projects, draft: lateDraft }
      } else if (allowLocalConflictRef.current && isMeaningfulProjects(projectsRef.current)) {
        candidate = { kind: 'main', label: '本地模式数据', projects: projectsRef.current }
      }
    }
    if (!candidate) {
      if (normalized.report.changed) applyRepairedCloud(remote, JSON.stringify(row.projects), version, updatedAt)
      else applyCloudSnapshot(remote, version, updatedAt)
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      return
    }
    if (isPristineDemoProjects(candidate.projects)) {
      // Ignore stale demo drafts; never let sample data overwrite an account.
      discardLocalCloudDrafts()
      applyCloudSnapshot(remote, version, updatedAt)
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      return
    }
    if (valuesEqual(candidate.projects, remote)) {
      if (normalized.report.changed) applyRepairedCloud(remote, JSON.stringify(row.projects), version, updatedAt)
      else applyCloudSnapshot(remote, version, updatedAt)
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      return
    }
    const draftBaseVersion = candidate.draft?.baseVersion ?? ack?.version ?? null
    const noRemoteChange = candidate.kind !== 'main'
      && ack !== null
      && ack.version === version
      && draftBaseVersion === version
      && valuesEqual(ack.projects, remote)
    if (noRemoteChange) {
      const effectiveAck: CloudAck = { schemaVersion: 1, userId, version, updatedAt, projects: remote }
      persistAck(version, updatedAt, remote)
      restoreLocalSource(candidate, effectiveAck)
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      queueCloudSave(projectsRef.current, version, { bumpRev: false, delay: 0 })
      return
    }
    const base = ack?.projects ?? (candidate.draft && candidate.draft.baseVersion === version ? remote : null)
    pendingConflictFromRemote({
      reason: 'load',
      base,
      local: candidate.projects,
      remote,
      remoteVersion: version,
      updatedAt,
      remoteRaw: JSON.stringify(row.projects),
      repaired: normalized.report.changed,
      remoteLabel: '云端',
    })
    cloudLoadStatusRef.current = 'conflict'
    setCloudLoadStatus('conflict')
  }

  async function loadCloud(userId: string, epoch: number, allowLocalConflict: boolean) {
    if (!supabase) return
    if (cloudLoadEpochRef.current === epoch && (cloudLoadStatusRef.current === 'loading' || cloudLoadStatusRef.current === 'ready')) return
    cloudLoadEpochRef.current = epoch
    allowLocalConflictRef.current = allowLocalConflict
    const ackRead = readAck(userId)
    const ack = ackRead.ack
    if (ackRead.corrupt) notify('云端确认快照损坏，已备份；将按冲突流程处理')
    const sources = readLocalSources(userId, allowLocalConflict, ack)
    if (sources.length > 1) {
      cloudLoadStatusRef.current = 'loading'
      setCloudLoadStatus('loading')
      pendingLoadRef.current = { userId, epoch, allowLocalConflict, ack, sources }
      setLocalSourceConflict({ sources, ack })
      setLocalSourceOpen(true)
      return
    }
    await continueCloudLoad(userId, epoch, sources[0] ?? null, ack)
  }

  async function resumeSync(reason: 'online' | 'visible' | 'subscribed' | 'manual' | 'ack' | 'realtime' | 'save-timeout' | 'read-retry' | 'token-refreshed') {
    if (!supabase || !userRef.current.id) return
    if (resyncRef.current) return
    if (savePausedRef.current || conflict || tabConflict || localSourceConflict) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOffline(true)
      return
    }
    setOffline(false)
    if (reason === 'online') {
      cloudRetryCountRef.current = 0
      cloudRetryExhaustedRef.current = false
    }
    if (reason === 'online' || reason === 'visible' || reason === 'subscribed' || reason === 'manual') {
      cloudReadRetryCountRef.current = 0
      cloudReadRetryExhaustedRef.current = false
    }
    if (cloudLoadStatusRef.current !== 'ready') {
      await loadCloud(userRef.current.id, epochRef.current, allowLocalConflictRef.current)
      return
    }
    const attempt = ++resyncAttemptRef.current
    resyncRef.current = true
    const epoch = epochRef.current
    const controller = new AbortController()
    let timeoutId: number | undefined
    const readTimeout = window.setTimeout(() => {
      if (attempt !== resyncAttemptRef.current) return
      resyncAttemptRef.current += 1
      resyncRef.current = false
      controller.abort()
      setCloudStatus('error')
      logSync('error', 'cloud-read-timeout', { reason, attempt, epoch })
      scheduleReadRetry(new Error('云端读取超时'))
    }, SYNC_READ_TIMEOUT_MS)
    timeoutId = readTimeout
    try {
      const { data, error } = await supabase
        .from('user_projects')
        .select('projects, version, updated_at')
        .eq('user_id', userRef.current.id)
        .abortSignal(controller.signal)
        .maybeSingle()
      if (epoch !== epochRef.current || attempt !== resyncAttemptRef.current) return
      if (error) throw error
      cloudReadRetryCountRef.current = 0
      cloudReadRetryExhaustedRef.current = false
      if (!data) {
        cloudNeedsReconcileRef.current = false
        if (isCloudDirty()) queueCloudSave(projectsRef.current, 0, { bumpRev: false })
        else setCloudStatus('saved')
        logSync('info', 'cloud-read-empty', { reason, attempt, epoch })
        return
      }
      const row = data as { projects?: unknown; version?: unknown; updated_at?: unknown }
      if (typeof row.version !== 'number' || !Array.isArray(row.projects)) {
        throw new Error('云端读取返回格式异常')
      }
      const version = row.version
      const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : null
      const normalized = normalizeProjects(row.projects)
      const remote = normalized.projects
      const decision = decideRemoteUpdate({
        baseVersion: cloudBaseVersionRef.current,
        incomingVersion: version,
        incomingProjects: remote,
        localProjects: projectsRef.current,
        ackProjects: cloudAckProjectsRef.current,
        localDirty: isCloudDirty(),
      })
      cloudNeedsReconcileRef.current = false
      logSync('info', 'cloud-read', {
        reason,
        attempt,
        epoch,
        version,
        baseVersion: cloudBaseVersionRef.current,
        decision,
        sameAsLocal: valuesEqual(remote, projectsRef.current),
        sameAsAck: cloudAckProjectsRef.current ? valuesEqual(remote, cloudAckProjectsRef.current) : false,
        pending: Boolean(cloudPendingRef.current),
        dirty: isCloudDirty(),
      })
      if (decision === 'ignore') {
        if (cloudPendingRef.current && !cloudRetryExhaustedRef.current) {
          setCloudStatus('saving')
          scheduleCloudFlush(0)
        } else {
          setCloudStatus('saved')
        }
        return
      }
      if (decision === 'ack') {
        acceptAcknowledgedRemote(version, updatedAt, remote)
        return
      }
      if (decision === 'apply') {
        applyCloudSnapshot(remote, version, updatedAt)
        return
      }
      pendingConflictFromRemote({
        reason: 'realtime',
        base: cloudAckProjectsRef.current,
        local: projectsRef.current,
        remote,
        remoteVersion: version,
        updatedAt,
        remoteRaw: JSON.stringify(row.projects),
        repaired: normalized.report.changed,
        remoteLabel: '云端',
      })
    } catch (error) {
      if (epoch !== epochRef.current || attempt !== resyncAttemptRef.current) return
      setCloudStatus('error')
      logSync('warn', 'cloud-read-error', {
        reason,
        attempt,
        epoch,
        error: error instanceof Error ? error.message : String(error),
      })
      scheduleReadRetry(error)
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      if (attempt === resyncAttemptRef.current) resyncRef.current = false
    }
  }

  function handleLocalStorageEvent(newValue: string | null) {
    if (!newValue || localWriteBlockedRef.current) return
    if (newValue === localSnapshotRef.current) return
    try {
      const parsed = JSON.parse(newValue) as unknown
      if (!Array.isArray(parsed)) return
      const { projects: incoming } = normalizeProjects(parsed)
      if (parsed.length > 0 && incoming.length === 0) return
      if (valuesEqual(incoming, projectsRef.current)) return
      const contentOnly = (list: Project[]) => list.filter(project => project.id !== PLAN_META_PROJECT_ID)
      if (valuesEqual(contentOnly(incoming), contentOnly(projectsRef.current))) return
      localTabConflictRef.current = true
      setLocalTabConflict({ incoming, incomingRaw: newValue })
    } catch {
      // Ignore an unparsable write; this tab keeps its current valid data.
    }
  }

  function handleDraftStorageEvent(newValue: string | null) {
    const userId = userRef.current.id
    if (!userId) return
    if (!newValue) return
    const read = readDraft(userId)
    const draft = read.draft
    if (!draft) return
    if (draft.writerTabId === tabIdRef.current) return
    if (valuesEqual(draft.projects, projectsRef.current)) {
      draftRef.current = draft
      draftStampRef.current = draft.stamp
      setDraftPending(true)
      return
    }
    if (isCloudDirty()) {
      const emergency = writeEmergencyDraft({
        schemaVersion: 1,
        userId,
        baseVersion: cloudBaseVersionRef.current,
        localRev: revRef.current,
        savedAt: '',
        writerTabId: tabIdRef.current,
        stamp: '',
        projects: projectsRef.current,
      })
      savePausedRef.current = true
      setTabConflict({ other: draft, localProjects: projectsRef.current })
      setTabConflictOpen(true)
      setTabConflictConfirm(false)
      setDraftPending(true)
      notify(emergency.ok
        ? '检测到另一标签页同时修改，已保存本标签页副本，请选择保留方式'
        : '检测到另一标签页同时修改，但本标签页副本保存失败')
      return
    }
    draftRef.current = draft
    draftStampRef.current = draft.stamp
    const guarded = applyTombstonesToProjects(draft.projects)
    applyLocalProjects(guarded, {
      baseVersion: draft.baseVersion,
      bumpRev: true,
      writeDraft: true,
      status: 'saved',
    })
    setDraftPending(true)
    queueCloudSave(guarded, draft.baseVersion, { bumpRev: false, delay: 0 })
  }

  function handleAckStorageEvent(newValue: string | null) {
    const userId = userRef.current.id
    if (!userId || !newValue) return
    const read = readAck(userId)
    const ack = read.ack
    if (!ack) return
    if (ack.version <= cloudBaseVersionRef.current) return
    if (isCloudDirty()) {
      setRemoteUpdateAvailable(true)
      return
    }
    applyCloudSnapshot(applyTombstonesToProjects(ack.projects), ack.version, ack.updatedAt)
  }


  function updateProjects(updater: (prev: Project[]) => Project[]) {
    const prev = projectsRef.current
    const withHistory = recordOverdueTasks(prev, today)
    const next = recordOverdueTasks(updater(withHistory), today)
    if (valuesEqual(next, prev)) return
    revRef.current += 1
    projectsRef.current = next
    if (supabase && userRef.current.id) persistLocalDraft(next, revRef.current)
    setProjects(next)
  }

  /**
   * Transactional commit for irreversible local operations.
   * Local mode writes localStorage before touching React state; cloud mode writes
   * the recovery draft before touching state, and refuses offline/unready sync.
   */
  function commitProjectsTransaction(next: Project[]): { ok: boolean; error?: string; cloud: 'local' | 'pending' } {
    if (valuesEqual(next, projectsRef.current)) {
      return { ok: true, cloud: supabase && userRef.current.id ? 'pending' : 'local' }
    }
    const cloud = Boolean(supabase && userRef.current.id)
    if (cloud) {
      if (offline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return { ok: false, error: '离线状态无法完成云端写入（删除或恢复），请联网后重试', cloud: 'pending' }
      }
      if (conflict || tabConflict || localSourceConflict) {
        return { ok: false, error: '存在未处理的同步冲突，请先处理冲突再执行删除', cloud: 'pending' }
      }
      if (savePausedRef.current) {
        return { ok: false, error: '云端同步已暂停，请先恢复同步再执行删除', cloud: 'pending' }
      }
      if (cloudLoadStatusRef.current !== 'ready') {
        return { ok: false, error: '云端数据尚未加载完成，暂时无法执行永久删除', cloud: 'pending' }
      }
      if (cloudStatus === 'error' || cloudRetryExhaustedRef.current) {
        return { ok: false, error: '云端同步存在错误，请先重试同步再执行删除', cloud: 'pending' }
      }
      if (remoteUpdateAvailable) {
        return { ok: false, error: '云端存在尚未应用的更新，请先同步再执行删除', cloud: 'pending' }
      }
      const userId = userRef.current.id
      if (!userId) return { ok: false, error: '未登录云端账号', cloud: 'pending' }
      const draft: CloudDraft = {
        schemaVersion: 1,
        userId,
        baseVersion: cloudBaseVersionRef.current,
        localRev: revRef.current + 1,
        savedAt: '',
        writerTabId: tabIdRef.current,
        stamp: '',
        projects: next,
      }
      const result = writeDraft(draft, draftStampRef.current)
      if (!result.ok || !result.draft) {
        return {
          ok: false,
          error: result.conflict
            ? '另一标签页正在修改数据，请先处理标签页冲突再执行删除'
            : `本地恢复草稿写入失败：${result.error || '浏览器存储不可用'}`,
          cloud: 'pending',
        }
      }
      draftRef.current = result.draft
      draftStampRef.current = result.draft.stamp
      draftErrorNotifiedRef.current = false
      setDraftPending(true)
      revRef.current += 1
      projectsRef.current = next
      lastObservedRef.current = JSON.stringify(next)
      setProjects(next)
      cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(next) }
      cloudAckedRevRef.current = Math.min(cloudAckedRevRef.current, revRef.current - 1)
      savePausedRef.current = false
      setCloudStatus('saving')
      scheduleCloudFlush(0)
      return { ok: true, cloud: 'pending' }
    }
    const saved = saveProjects(next)
    if (!saved.ok) return { ok: false, error: `本地保存失败：${saved.error || '浏览器存储不可用'}`, cloud: 'local' }
    revRef.current += 1
    projectsRef.current = next
    lastObservedRef.current = JSON.stringify(next)
    localSnapshotRef.current = lastObservedRef.current
    localErrorNotifiedRef.current = false
    setProjects(next)
    setLocalStatus('saved')
    return { ok: true, cloud: 'local' }
  }
  function applyTombstonesToProjects(incoming: Project[], extraMeta?: PlanMeta | null): Project[] {
    const tombstones = mergeTombstones(
      getPlanMeta(projectsRef.current).tombstones,
      getPlanMeta(incoming).tombstones,
      extraMeta?.tombstones,
    )
    const projectIds = new Set(tombstones.filter(item => item.kind === 'project').map(item => item.id))
    return incoming
      .filter(project => !projectIds.has(project.id))
      .map(project => project.id === PLAN_META_PROJECT_ID && project.planflowMeta
        ? { ...project, planflowMeta: filterTombstonedMeta({ ...project.planflowMeta, tombstones }) }
        : project)
  }

  function askConfirm(config: ConfirmState) {
    setConfirmDialog(config)
  }

  const undoTask = useRef<null|(()=>void)>(null)
  function toggleLiveTask(task:Task) {
    const ref=findTaskRef(projectsRef.current,task.id)
    if(!ref||ref.task.status!==task.status)return
    const {project,stage,task:before}=ref
    const after=applyTaskStatus(before,before.status==='done'?'doing':'done')
    const epoch=epochRef.current
    patchTask(project.id,stage.id,task.id,()=>after)
    notify(after.status==='done'?'任务已完成':'任务已重新打开',()=>{
      const current=findTaskRef(projectsRef.current,task.id)
      if(epoch!==epochRef.current||current?.project.id!==project.id||current.stage.id!==stage.id||!valuesEqual(current.task,after)){
        notify('任务已变化，无法撤销')
        return
      }
      patchTask(project.id,stage.id,task.id,()=>before)
      notify('已撤销')
    })
  }
  function notify(msg: string, undo?:()=>void) {
    undoTask.current=undo??null
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null
      undoTask.current=null
      setToast('')
    }, undo?4000:msg==='再按一次退出'?2000:2600)
  }
  const trafficToken = useRef(getCloudAccessToken).current
  async function getCloudAccessToken(): Promise<string | null> {
    if (!supabase) return null
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  }
  const applyAiDay:ApplyDay=candidate=>{
    const session=aiActionSessionRef.current
    const userId=userRef.current.id
    if(!session||!userId||cloudLoadStatusRef.current!=='ready'||conflict||tabConflict||localSourceConflict||savePausedRef.current){
      return {ok:false,error:'请先完成账号加载或处理同步冲突，再确认排程。'}
    }
    return confirmDay(candidate,projectsRef.current,{
      session,userId,writeEnabled:AI_WRITE_UI_ENABLED,preferences:loadPreferences(userId),
      now:localDateTimeString(),idFactory:uid,apply:next=>updateProjects(()=>next)
    })
  }
  function applyAiOperation(candidate: AiWriteCandidate): { ok: boolean; error?: string; code?: string; cloud?: 'local' | 'pending' } {
    if (!AI_WRITE_UI_ENABLED) return { ok: false, error: 'AI 写操作未在当前环境启用' }
    const session = aiWriteSessionRef.current
    if (!session) return { ok: false, error: '写操作会话不可用' }
    const result = session.confirm(candidate, projectsRef.current, {
      permissions: new Set<AiWritePermission>(['plan:write']),
      now: new Date().toISOString(),
      newTaskId: uid(),
      apply: next => {
        updateProjects(() => next)
        return { cloud: supabase && userRef.current.id ? 'pending' : 'local' }
      },
    })
    if (isAiWriteFailure(result)) return { ok: false, error: result.error, code: result.code }
    return { ok: true, cloud: result.value.cloud }
  }
  function applyAiAction(candidate: AiActionCandidate): { ok: boolean; error?: string; code?: string; cloud?: 'local' | 'pending'; resultId?: string } {
    if (!AI_WRITE_UI_ENABLED) return { ok: false, error: 'AI 写操作未在当前环境启用' }
    const session = aiActionSessionRef.current
    if (!session) return { ok: false, error: '写操作会话不可用' }
    const result = session.confirm(candidate, projectsRef.current, {
      permissions: new Set<AiWritePermission>(['plan:write']),
      now: new Date().toISOString(),
      today,
      newTaskId: uid(),
      newProjectId: uid(),
      newStageId: uid(),
      idFactory: uid,
      apply: next => {
        updateProjects(() => next)
        return { cloud: supabase && userRef.current.id ? 'pending' : 'local' }
      },
    })
    if (isAiWriteFailure(result)) return { ok: false, error: result.error, code: result.code }
    return { ok: true, cloud: result.value.cloud, resultId: result.value.resultId }
  }
  async function signIn(e: React.FormEvent) {
    e.preventDefault(); if (!supabase) return
    const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
    if (error) notify(error.message); else { setAuthOpen(false); notify('登录成功') }
  }
  async function performSignOut() {
    await supabase?.auth.signOut()
    notify('已退出登录')
  }

  function signOut() {
    const dirty = Boolean(cloudPendingRef.current) || cloudRepairPendingRef.current || hasUnsyncedCloudContent()
    if (!dirty) { void performSignOut(); return }
    askConfirm({
      title: '退出登录',
      message: '当前有未同步到云端的修改。退出前会先导出备份；如果备份失败，将取消退出。',
      confirmLabel: '导出并退出',
      danger: true,
      onConfirm: async () => {
        const exported = downloadJson(projects, `planflow-before-signout-${today}.json`)
        if (!exported) { notify('备份导出失败，已取消退出'); return }
        await performSignOut()
      },
    })
  }

  function patchProject(projectId: string, fn: (p: Project) => Project) {
    if (templateDraft && templateDraft.draft.id === projectId) {
      setTemplateDraft(current => current ? { ...current, draft: fn(current.draft) } : current)
      return
    }
    updateProjects(prev => prev.map(p => p.id === projectId ? fn(p) : p))
  }
  function patchTask(projectId: string, stageId: string, taskId: string, fn: (t: Task) => Task) {
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.map(t => t.id === taskId ? fn(t) : t) } : s) }))
  }
  function toggleSubtask(projectId: string, stageId: string, taskId: string, subtaskId: string, done: boolean) {
    patchTask(projectId, stageId, taskId, t => {
      const target = findSubtaskNode(t.subtasks, subtaskId)
      if (!target) return t
      const subtasks = toggleSubtaskTree(t.subtasks, subtaskId, done)
      const status: Status = allSubtasksDone(subtasks) ? 'done' : t.status === 'done' ? 'doing' : t.status
      return applyTaskStatus({ ...t, subtasks }, status)
    })
  }
  function toggleStage(id: string) { setExpandedStages(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]) }
  function createProject(form: HTMLFormElement) {
    const fd = new FormData(form)
    const projectTimeError = projectDateError(String(fd.get('startDate') || ''), String(fd.get('endDate') || ''))
    if (projectTimeError) { notify(projectTimeError); return }
    const templateId = String(fd.get('templateId') || '')
    const templateOption = templateProjectOptions.find(option => option.id === templateId)
    if (templateOption) {
      const copy = buildFromTemplate(templateOption.project, {
        title: String(fd.get('title') || templateOption.project.title), description: String(fd.get('description') || ''),
        category: String(fd.get('category') || templateOption.project.category), color: String(fd.get('color') || templateOption.project.color),
        priority: (fd.get('priority') as Priority) || templateOption.project.priority, status: (fd.get('status') as ProjectStatus) || 'active',
        startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || ''),
        notes: String(fd.get('notes') || ''), pinned: fd.get('pinned') === 'on',
      })
      updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); setPage('projects'); setShowProjectModal(false); notify('已从模板创建项目')
      return
    }
    const p: Project = {
      id: uid(), title: String(fd.get('title') || '新项目'), description: String(fd.get('description') || ''),
      category: String(fd.get('category') || '个人项目'), color: String(fd.get('color') || '#6d75df'),
      priority: fd.get('priority') as Priority, status: (fd.get('status') as ProjectStatus) || 'active',
      startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || ''),
      notes: String(fd.get('notes') || ''), pinned: fd.get('pinned') === 'on',
      stages: [{ id: uid(), title: '阶段一', description: '添加阶段说明', startDate: today, endDate: '', tasks: [] }],
    }
    updateProjects(prev => [p, ...prev]); setActiveProjectId(p.id); setPage('projects'); setShowProjectModal(false); notify('项目已创建')
  }
  function saveProject(form: HTMLFormElement) {
    if (!editingProject) return
    const fd = new FormData(form)
    const projectTimeError = projectDateError(String(fd.get('startDate') || ''), String(fd.get('endDate') || ''))
    if (projectTimeError) { notify(projectTimeError); return }
    const notes = String(fd.get('notes') || '')
    const pinned = fd.get('pinned') === 'on'
    patchProject(editingProject.id, p => {
      const next: Project = { ...p, title: String(fd.get('title')), description: String(fd.get('description')), category: String(fd.get('category')), color: String(fd.get('color') || p.color), priority: fd.get('priority') as Priority, status: fd.get('status') as ProjectStatus, startDate: String(fd.get('startDate')), endDate: String(fd.get('endDate')) }
      if (notes) next.notes = notes; else delete next.notes
      if (pinned) next.pinned = true; else delete next.pinned
      return next
    })
    setEditingProject(null); notify('项目已更新')
  }
  function saveStage(form: HTMLFormElement) {
    if (!showStageModal) return
    const fd = new FormData(form)
    const values = { title: String(fd.get('title') || '新阶段'), description: String(fd.get('description') || ''), startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || '') }
    const stageProject = templateDraft?.draft.id === showStageModal.projectId ? templateDraft.draft : projects.find(item => item.id === showStageModal.projectId)
    const stageTimeError = stageDateError(values.startDate, values.endDate, stageProject?.startDate, stageProject?.endDate)
    if (stageTimeError) { notify(stageTimeError); return }
    const existing = showStageModal.stage
    const newId = uid()
    patchProject(showStageModal.projectId, p => ({ ...p, stages: existing ? p.stages.map(s => s.id === existing.id ? { ...s, ...values } : s) : [...p.stages, { id: newId, ...values, tasks: [] }] }))
    if (!existing) setExpandedStages(v => [...v, newId])
    setShowStageModal(null); notify(existing ? '阶段已更新' : '阶段已添加')
  }
  function reorderStage(projectId: string, stageId: string, direction: -1 | 1) {
    patchProject(projectId, p => ({ ...p, stages: moveItemBy(p.stages, stageId, direction) }))
  }
  function reorderStageTo(projectId: string, draggedId: string, targetId: string, after: boolean) {
    patchProject(projectId, p => ({ ...p, stages: moveItemTo(p.stages, draggedId, targetId, after) }))
  }
  function moveTask(projectId: string, stageId: string, taskId: string, direction: -1 | 1) {
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(stage => stage.id !== stageId ? stage : ({ ...stage, tasks: moveItemBy(stage.tasks, taskId, direction) })) }))
  }
  function reorderTaskTo(projectId: string, stageId: string, draggedId: string, targetId: string, after: boolean) {
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(stage => stage.id !== stageId ? stage : ({ ...stage, tasks: moveItemTo(stage.tasks, draggedId, targetId, after) })) }))
  }
  function toggleStageDone(projectId: string, stage: Stage) {
    const complete = stage.tasks.length > 0 && stage.tasks.every(t => t.status === 'done')
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stage.id ? { ...s, tasks: s.tasks.map(t => applyTaskStatus(t, complete ? 'doing' : 'done')) } : s) }))
    notify(complete ? '阶段已重新打开' : '阶段已标记完成')
  }
  function togglePinned(projectId: string) {
    patchProject(projectId, p => ({ ...p, pinned: !p.pinned }))
  }
  function setProjectStatus(projectId: string, status: ProjectStatus) {
    patchProject(projectId, p => ({ ...p, status }))
    notify(`项目状态已改为${projectStatusLabel[status]}`)
  }
  function saveAsTemplate(project: Project) {
    const copy = duplicateProject(project, uid, '模板')
    copy.isTemplate = true; copy.pinned = false
    updateProjects(prev => [copy, ...prev]); notify('已保存为模板')
  }
  function buildFromTemplate(template: Project, overrides: Partial<Project> = {}): Project {
    return buildProjectFromTemplate(template, uid, overrides)
  }

  function instantiateTemplate(template: Project) {
    const copy = buildFromTemplate(template)
    updateProjects(prev => [copy, ...prev])
    setActiveProjectId(copy.id); setEditingTemplateId(null); setPage('projects')
    notify('已从模板创建项目')
  }

  function startTemplateDraft(project: Project) {
    const draft = duplicateProject(project, uid, '')
    draft.isTemplate = true; draft.isDemo = false; draft.pinned = false; draft.status = 'active'
    setTemplateDraft({ source: project, draft })
    setEditingTemplateId(null)
    setExpandedStages(draft.stages.map(stage => stage.id))
    setPage('templates')
    notify('已打开模板副本；保存后才会加入“我的模板”')
  }

  function discardTemplateDraft() {
    if (!templateDraft) { setEditingTemplateId(null); return }
    if (templateContentEqual(templateDraft.source, templateDraft.draft)) { clearTemplateDraft(userRef.current.id); setTemplateDraft(null); return }
    askConfirm({
      title: '放弃模板修改',
      message: '当前模板副本有未保存的修改，放弃后不会创建或更新“我的模板”。',
      confirmLabel: '放弃修改',
      danger: true,
      onConfirm: () => { clearTemplateDraft(userRef.current.id); setTemplateDraft(null) },
    })
  }

  function saveTemplateDraft() {
    if (!templateDraft) return
    if (templateContentEqual(templateDraft.source, templateDraft.draft)) {
      notify('模板内容没有变化，未创建重复模板')
      clearTemplateDraft(userRef.current.id)
      setTemplateDraft(null)
      return
    }
    const saved = { ...templateDraft.draft, isTemplate: true, isDemo: false, pinned: false }
    updateProjects(prev => [saved, ...prev])
    setEditingTemplateId(saved.id)
    clearTemplateDraft(userRef.current.id)
    setTemplateDraft(null)
    notify('已保存到“我的模板”')
  }

  function createBlankTemplate() {
    const stageId = uid()
    const template: Project = {
      id: uid(), title: '新模板', description: '', category: '模板', color: '#6d75df', priority: 'medium', status: 'active', startDate: today, endDate: '', isTemplate: true,
      stages: [{ id: stageId, title: '阶段一', description: '', startDate: today, endDate: '', tasks: [] }],
    }
    updateProjects(prev => [template, ...prev])
    setEditingTemplateId(template.id); setExpandedStages([stageId]); setPage('templates')
    notify('空白模板已创建')
  }
  function removeTemplate(templateId: string) {
    const template = templates.find(item => item.id === templateId)
    if (!template) return
    askConfirm({
      title: '删除模板',
      message: `将删除模板「${template.title}」及其 ${template.stages.length} 个阶段结构，不会影响已经创建的项目。`,
      confirmLabel: '删除模板',
      danger: true,
      onConfirm: () => { updateProjects(prev => prev.filter(p => p.id !== templateId)); notify('模板已删除') },
    })
  }
  function removeStage(projectId: string, stageId: string) {
    const project = templateDraft?.draft.id === projectId ? templateDraft.draft : projects.find(p => p.id === projectId)
    const stage = project?.stages.find(s => s.id === stageId)
    if (!stage) return
    askConfirm({
      title: '删除阶段',
      message: `将删除阶段「${stage.title}」以及其中的 ${stage.tasks.length} 个任务、${stage.tasks.reduce((sum, task) => sum + task.subtasks.length, 0)} 个子任务。此操作不可撤销。`,
      confirmLabel: '删除阶段',
      danger: true,
      onConfirm: () => {
        const remove = (p: Project) => ({ ...p, stages: p.stages.filter(s => s.id !== stageId) })
        if (templateDraft?.draft.id === projectId) patchProject(projectId, remove)
        else updateProjects(prev => {
          const removed = prev.map(p => p.id === projectId ? remove(p) : p)
          const refs = stage.tasks.map(task => ({ taskId: task.id, taskTitle: task.title, projectTitle: project?.title || '', stageTitle: stage.title }))
          return pruneTaskMetaRefs(snapshotTaskHistory(removed, refs), new Set(stage.tasks.map(task => task.id)))
        })
        broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
        notify('阶段已删除')
      },
    })
  }
  function saveTask(form: HTMLFormElement) {
    if (!showTaskModal) return
    const fd = new FormData(form); const old = showTaskModal.task
    const parseLines = (key: string) => String(fd.get(key) || '').split('\n').map(x => x.trim()).filter(Boolean)
    const tags = String(fd.get('tags') || '').split(/[,，]/).map(x => x.trim()).filter(Boolean)
    const resources = parseLines('resources').map((line, index) => {
      const [title, url = ''] = line.split('|').map(x => x.trim())
      return { id: old?.resources[index]?.id ?? uid(), title: title || `资料 ${index + 1}`, url }
    })
    const manualHours = Math.max(0, Number(fd.get('manualActualHours') || 0))
    const timed = old ? timedHours(planMeta.timeEntries, old.id) : 0
    const plannedStart = old?.plannedStart ?? ''
    const plannedEnd = old?.plannedEnd ?? ''
    const t: Task = { ...(old || emptyTask()), title: String(fd.get('title') || '').trim(), description: String(fd.get('description') || ''), priority: fd.get('priority') as Priority, status: (fd.get('status') as Status) || 'todo', startDate: String(fd.get('startDate') || ''), dueDate: String(fd.get('dueDate') || ''), plannedStart, plannedEnd, estimatedHours: Number(fd.get('hours') || 0), manualActualHours: manualHours, actualHours: totalActualHours(manualHours, timed, old?.focusSeconds ?? 0), tags, resources, completionCriteria: String(fd.get('criteria') || ''), steps: parseLines('steps'), cautions: parseLines('cautions') }
    const importance = String(fd.get('importance') || '') as QuadrantLevel | ''
    const urgency = String(fd.get('urgency') || '') as QuadrantLevel | ''
    if (importance) t.importance = importance
    else delete t.importance
    if (urgency) t.urgency = urgency
    else delete t.urgency
    const taskProject = templateDraft?.draft.id === showTaskModal.projectId ? templateDraft.draft : projects.find(item => item.id === showTaskModal.projectId)
    const taskStage = taskProject?.stages.find(item => item.id === showTaskModal.stageId)
    const isTemplateTask = Boolean(taskProject?.isTemplate)
    t.reminderEnabled = fd.has('reminderEnabled')
    if(fd.has('allowParallel')) t.allowParallel=true
    else delete t.allowParallel
    const checkinSelection = String(fd.get('checkinId') || '')
    if (isTemplateTask) delete t.checkinId
    else if (checkinSelection === '__new__') t.checkinId = uid()
    else if (checkinSelection) {
      const linkedCheckin = planMeta.checkinTasks.find(item => item.id === checkinSelection)
      const linkedTask = projects.flatMap(allTasks).find(item => item.id !== old?.id && item.checkinId === checkinSelection)
      if (!linkedCheckin) delete t.checkinId
      else if (linkedTask) { notify(`该打卡已关联任务「${linkedTask.title}」，不能重复关联`); return }
      else t.checkinId = checkinSelection
    } else delete t.checkinId
    const timeError = taskTimeError(t, taskProject && taskStage ? { projectStart: taskProject.startDate, projectEnd: taskProject.endDate, stageStart: taskStage.startDate, stageEnd: taskStage.endDate } : undefined)
    if (timeError) { notify(timeError); return }
    const nextTask = applyTaskStatus(t, t.status)
    const withTask = (list: Project[]) => list.map(p => p.id !== showTaskModal.projectId ? p : ({ ...p, stages: p.stages.map(s => s.id === showTaskModal.stageId ? { ...s, tasks: old ? s.tasks.map(x => x.id === old.id ? nextTask : x) : [...s.tasks, nextTask] } : s) }))
    if (!isTemplateTask && checkinSelection === '__new__' && t.checkinId) {
      const checkinId = t.checkinId
      const now = new Date().toISOString()
      let createdOk = false
      updateProjects(prev => {
        const created = createCheckinTaskInDocument(prev, { title: t.title, description: '', startDate: '', endDate: '' }, checkinId, now, fd.has('allowMultiplePerDay'))
        if (created.ok === false) return prev
        createdOk = true
        return withTask(created.value.projects)
      })
      if (!createdOk) { notify('关联打卡创建失败'); return }
    } else {
      patchProject(showTaskModal.projectId, p => withTask([p])[0])
    }
    setShowTaskModal(null); notify(old ? '任务已更新' : '任务已创建')
  }
  function deleteTask(projectId: string, stageId: string, taskId: string) {
    const task = (templateDraft?.draft.id === projectId ? templateDraft.draft : projects.find(p => p.id === projectId))?.stages.find(s => s.id === stageId)?.tasks.find(t => t.id === taskId)
    if (!task) return
    askConfirm({
      title: '删除任务',
      message: `将删除任务「${task.title}」、${task.subtasks.length} 个子任务和 ${task.notes.length} 条执行记录。此操作不可撤销。`,
      confirmLabel: '删除任务',
      danger: true,
      onConfirm: () => {
        const remove = (p: Project) => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.filter(t => t.id !== taskId) } : s) })
        if (templateDraft?.draft.id === projectId) patchProject(projectId, remove)
        else updateProjects(prev => removeTaskFromDocument(prev, projectId, stageId, taskId).projects)
        broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
        setSelectedTask(null); notify('任务已删除')
      },
    })
  }
  function addSubtask(title: string, parentId?: string) {
    if (!selected || !title.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => {
      const subtasks = addSubtaskNode(t.subtasks, parentId, { id: uid(), title: title.trim(), done: false })
      const status: Status = t.status === 'done' ? 'doing' : t.status
      return applyTaskStatus({ ...t, subtasks }, status)
    })
    notify(parentId ? '子任务已添加' : '子任务已添加')
  }
  function editSubtask(subtaskId: string, title: string) {
    if (!selected || !title.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, subtasks: updateSubtaskTitle(t.subtasks, subtaskId, title.trim()) }))
    notify('子任务已更新')
  }
  function moveSubtask(subtaskId: string, direction: -1 | 1 | SubtaskDrop) {
    if (!selected) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => {
      if(typeof direction==='number')return {...t,subtasks:moveSubtaskNode(t.subtasks,subtaskId,direction)}
      const subtasks=relocateSubtask(t.subtasks,subtaskId,direction)
      if(subtasks===t.subtasks)return t
      const status=allSubtasksDone(subtasks)?'done':t.status==='done'?'doing':t.status
      return status===t.status?{...t,subtasks}:applyTaskStatus({...t,subtasks},status)
    })
  }
  function addNote(content: string) {
    if (!selected || !content.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, notes: [{ id: uid(), date: today, content: content.trim() }, ...t.notes] }))
    notify('执行记录已保存')
  }
  function editNote(noteId: string, date: string, content: string) {
    if (!selected || !content.trim() || !isDateString(date)) return notify('执行记录日期或内容无效')
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, notes: t.notes.map(note => note.id === noteId ? { ...note, date, content: content.trim(), updatedAt: new Date().toISOString() } : note) }))
    notify('执行记录已更新')
  }
  function deleteSubtask(subtaskId: string) {
    if (!selected) return
    const subtask = findSubtaskNode(selected.task.subtasks, subtaskId)
    if (!subtask) return
    const nestedCount = countSubtasks(subtask.children ?? []).total
    askConfirm({
      title: '删除子任务',
      message: `将从任务「${selected.task.title}」中删除子任务「${subtask.title}」${nestedCount ? `及其下 ${nestedCount} 个子项` : ''}。此操作不可撤销。`,
      confirmLabel: '删除子任务', danger: true,
      onConfirm: () => { patchTask(selected.project.id, selected.stage.id, selected.task.id, t => { const subtasks = removeSubtaskNode(t.subtasks, subtaskId); return { ...t, subtasks } }); notify('子任务已删除') },
    })
  }
  function deleteNote(noteId: string) {
    if (!selected) return
    const note = selected.task.notes.find(item => item.id === noteId)
    if (!note) return
    askConfirm({
      title: '删除执行记录',
      message: `将删除「${fmt(note.date)}」的执行记录：${note.content.slice(0, 60)}${note.content.length > 60 ? '…' : ''}。此操作不可撤销。`,
      confirmLabel: '删除记录', danger: true,
      onConfirm: () => { patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, notes: t.notes.filter(item => item.id !== noteId) })); notify('执行记录已删除') },
    })
  }
  function deleteFocusSession(session: FocusSession) {
    askConfirm({
      title: '删除专注记录',
      message: `将删除 ${fmt(session.endedAt.slice(0, 10))} 的${session.mode === 'focus' ? '专注' : '休息'}记录（${session.minutes} 分钟）。此操作不可撤销。`,
      confirmLabel: '删除记录', danger: true,
      onConfirm: () => {
        const now = new Date().toISOString()
        updateProjects(prev => {
          const withoutSession = removeFocusSession(prev, session.id)
          return updatePlanMeta(withoutSession, meta => addTombstones(meta, [{ id: session.id, kind: 'focusSession' }], now))
        })
        notify('专注记录已删除')
      },
    })
  }
  function exportData() {
    const ok = downloadJson({ version: 3, exportedAt: new Date().toISOString(), projects, reviews: planMeta.reviews }, `planflow-backup-${today}.json`)
    if (ok) {
      markBackupExported(today)
      setBackupReminder(null)
    }
    notify(ok ? '备份文件已导出（含项目与复盘记录）' : '导出失败，请检查浏览器下载权限')
  }
  function importBlockReason(): string | null {
    if (supabase && userRef.current.id) {
      if (cloudLoadStatusRef.current !== 'ready') return '云端同步尚未就绪，请稍后再导入'
      if (cloudRetryExhaustedRef.current || cloudStatus === 'error') return '云端同步存在错误，请先手动重试'
      return null
    }
    if (localWriteBlockedRef.current) return '原始数据尚未备份，无法导入'
    if (localStatus === 'error') return '本地保存存在错误，请先重试保存'
    return null
  }
  function importData(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return
    const reason = importBlockReason()
    if (reason) {
      notify(reason)
      e.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown
        const source = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { projects?: unknown }).projects) ? (parsed as { projects: unknown[] }).projects : null)
        if (!source) throw new Error('根节点不是项目数组')
        const { projects: normalized, report } = normalizeProjects(source)
        if (source.length > 0 && normalized.length === 0) throw new Error('没有可用项目')
        const importedReviews = !Array.isArray(parsed) && parsed && typeof parsed === 'object'
          ? sanitizeReviews((parsed as { reviews?: unknown }).reviews)
          : undefined
        let importedProjects = normalized
        if (!hasPlanMeta(importedProjects)) importedProjects = upsertPlanMeta(importedProjects, getPlanMeta(projectsRef.current))
        importedProjects = mergeImportedOverdueMarks(projectsRef.current, importedProjects)
        if (importedReviews && importedReviews.length > 0) importedProjects = mergeReviewsInto(importedProjects, importedReviews)
        const dateIssues = validateProjectDateRanges(importedProjects)
        setPendingImport({ projects: importedProjects, report, stats: projectStats(importedProjects), reviews: importedReviews, dateIssues })
      } catch {
        notify('导入失败，请选择 PlanFlow JSON 备份')
      }
    }
    reader.readAsText(file); e.target.value = ''
  }
  function cancelImport() { setPendingImport(null) }
  function confirmImport() {
    if (!pendingImport) return
    const reason = importBlockReason()
    if (reason) { notify(reason); return }
    const backupKey = saveRawBackup(JSON.stringify(projects), PREIMPORT_BACKUP_PREFIX)
    if (!backupKey) { notify('导入前本地备份失败，已取消导入'); return }
    if (!downloadJson(projects, `planflow-backup-before-import-${today}.json`)) {
      notify('导入前备份文件生成失败，已取消导入')
      return
    }
    const imported = pendingImport.projects
    const payload = JSON.stringify(imported)
    if (!supabase || !userRef.current.id) {
      const result = saveProjects(imported)
      if (!result.ok) {
        notify(`导入失败：本地保存失败（${result.error || '浏览器存储不可用'}）`)
        return
      }
      lastObservedRef.current = payload
      localSnapshotRef.current = payload
      localErrorNotifiedRef.current = false
      setLocalStatus('saved')
      setPendingImport(null)
      updateProjects(() => imported)
      notify('导入完成，已保存到本地；导入前数据已备份')
      return
    }
    lastObservedRef.current = payload
    setPendingImport(null)
    updateProjects(() => imported)
    cloudRepairPendingRef.current = false
    setCloudRepairPending(false)
    cloudPendingRef.current = { rev: revRef.current, payload }
    setCloudStatus('saving')
    scheduleCloudFlush(0)
    notify('已导入，正在同步云端；导入前数据已备份')
  }
  function resetDemo() {
    const stats = projectStats(workProjects)
    askConfirm({
      title: '恢复示例数据',
      message: `将用内置示例覆盖当前的 ${stats.projects} 个项目、${stats.stages} 个阶段和 ${stats.tasks} 个任务。建议先在设置页导出备份。`,
      confirmLabel: '恢复示例',
      danger: true,
      onConfirm: () => {
        updateProjects(prev => resetDemoKeepingHistory(prev, cloneDemo())); setActiveProjectId('demo-thesis'); setExpandedStages(['st2', 'st3']); setSelectedTask(null); setPage('home'); notify('示例数据已恢复')
      },
    })
  }
  function archiveProject(project: Project, archive = project.status !== 'archived') {
    if (project.isTemplate || project.isSystem) return
    askConfirm({
      title: archive ? '归档项目' : '恢复归档',
      message: archive
        ? `将归档项目「${project.title}」。项目、阶段、任务、计时和复盘数据都会保留；首页和默认项目列表将不再展示它。`
        : `将项目「${project.title}」恢复到进行中状态，并重新出现在默认项目列表中。`,
      confirmLabel: archive ? '归档项目' : '恢复归档',
      danger: false,
      onConfirm: () => {
        updateProjects(prev => prev.map(item => item.id === project.id ? { ...item, status: archive ? 'archived' : 'active' } : item))
        notify(archive ? '项目已归档，可在项目列表的归档筛选中恢复' : '项目已恢复归档')
      },
    })
  }
  function deleteProject(project: Project) {
    const stats = projectStats([project])
    askConfirm({
      title: '删除项目',
      message: `将删除项目「${project.title}」、${stats.stages} 个阶段和 ${stats.tasks} 个任务。此操作不可撤销。`,
      confirmLabel: '删除项目',
      danger: true,
      onConfirm: () => {
        const taskIds = new Set(project.stages.flatMap(stage => stage.tasks.map(task => task.id)))
        updateProjects(prev => {
          const refs = project.stages.flatMap(stage => stage.tasks.map(task => ({ taskId: task.id, taskTitle: task.title, projectTitle: project.title, stageTitle: stage.title })))
          const snapshotted = snapshotTaskHistory(prev.filter(item => item.id !== project.id), refs)
          const next = pruneTaskMetaRefs(snapshotted, taskIds)
          return updatePlanMeta(next, meta => addTombstones({...meta,importantDays:meta.importantDays?.map(d=>d.projectId===project.id?{...d,projectId:''}:d)}, [{ id: project.id, kind: 'project' }], new Date().toISOString()))
        })
        broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
        setActiveProjectId(workProjects.find(item => item.id !== project.id)?.id || '')
        setSelectedTask(null)
        setPage('home')
        notify('项目已删除')
      },
    })
  }
  function permanentlyDeleteArchivedProject(project: Project): DeleteOutcome {
    if (project.status !== 'archived' || project.isTemplate || project.isSystem) {
      return { ok: false, error: '只能永久删除归档项目' }
    }
    const now = new Date().toISOString()
    const beforeBytes = utf8Bytes(JSON.stringify(projectsRef.current))
    const taskIds = new Set(project.stages.flatMap(stage => stage.tasks.map(task => task.id)))
    const refs = project.stages.flatMap(stage => stage.tasks.map(task => ({ taskId: task.id, taskTitle: task.title, projectTitle: project.title, stageTitle: stage.title })))
    const withHistory = recordOverdueTasks(projectsRef.current, today)
    let next = snapshotTaskHistory(withHistory.filter(item => item.id !== project.id), refs)
    next = pruneTaskMetaRefs(next, taskIds)
    next = updatePlanMeta(next, current => addTombstones(current, [{ id: project.id, kind: 'project' }], now))
    const commit = commitProjectsTransaction(next)
    if (!commit.ok) return { ok: false, error: commit.error || '删除失败，原数据未改变' }
    const afterBytes = utf8Bytes(JSON.stringify(projectsRef.current))
    if (activeProjectId === project.id) {
      setActiveProjectId(projectsRef.current.find(item => !item.isSystem && !item.isTemplate && item.id !== project.id)?.id || '')
      setSelectedTask(null)
    }
    notify(commit.cloud === 'pending' ? '归档项目已永久删除，云端同步中' : '归档项目已永久删除')
    return { ok: true, cloud: commit.cloud, beforeBytes, afterBytes }
  }

  function cleanupHistory(request: CleanupRequest): CleanupResult {
    const now = new Date().toISOString()
    const result = applyCleanup(projectsRef.current, request, now)
    if (!result.ok || !result.next || result.deletedCount === 0) return result
    const commit = commitProjectsTransaction(result.next)
    if (!commit.ok) return { ...result, ok: false, error: commit.error }
    const label = request.kind === 'timeEntries' ? '计时记录' : request.kind === 'focusSessions' ? '专注记录' : '打卡记录'
    notify(commit.cloud === 'pending'
      ? `已删除 ${result.deletedCount} 条${label}，汇总已保留，云端同步中`
      : `已删除 ${result.deletedCount} 条${label}，历史汇总已保留`)
    return { ...result, cloud: commit.cloud }
  }

  function exportStorageKey(key: string): boolean {
    const raw = getStorage()?.getItem(key)
    if (typeof raw !== 'string') { notify('副本不存在或无法读取'); return false }
    const safe = key.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80)
    const ok = downloadText(raw, `planflow-copy-${safe}-${today}.json`, 'application/json')
    if (!ok) notify('副本导出失败，未执行任何删除')
    return ok
  }

  function deleteStorageKey(key: string): { ok: boolean; error?: string } {
    const storage = getStorage()
    if (!storage) return { ok: false, error: '浏览器 localStorage 不可用' }
    if (key === 'planflow-v1-projects') return { ok: false, error: '主数据是当前唯一本地来源，不能在此删除' }
    if (key === 'planflow-v1-reviews' || key.startsWith('planflow-v1-reviews:')) return { ok: false, error: '旧复盘数据按本轮约束保留，不能在副本中心删除' }
    const userId = userRef.current.id
    try {
      const raw = storage.getItem(key)
      if (raw === null) return { ok: false, error: '副本不存在或已被删除' }
      const description = describeStorageEntry(key, raw)
      if (userId && key === CLOUD_ACK_PREFIX + userId && !description.empty) {
        return { ok: false, error: '非空的云端确认快照是同步基准，不能删除' }
      }
      if (userId && key === CLOUD_DRAFT_PREFIX + userId && (draftPending || draftRef.current)) {
        return { ok: false, error: '当前账号存在待同步草稿，不能删除' }
      }
      if (userId && key === `${CLOUD_EMERGENCY_PREFIX}${userId}:${tabIdRef.current}` && (draftPending || draftRef.current)) {
        return { ok: false, error: '当前标签页存在未处理副本，不能删除' }
      }
      storage.removeItem(key)
      if (storage.getItem(key) !== null) return { ok: false, error: '删除后仍能读取该 key，操作失败' }
      notify('本地副本已永久删除')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  function restoreStorageKey(key: string): RestoreOutcome {
    const storage = getStorage()
    if (!storage) return { ok: false, error: '浏览器 localStorage 不可用' }
    const raw = storage.getItem(key)
    if (typeof raw !== 'string') return { ok: false, error: '副本不存在' }
    const userId = userRef.current.id
    if (userId && key === CLOUD_DRAFT_PREFIX + userId) adoptDraftStamp(userId)
    const parsed = parseStoredProjects(raw)
    if (parsed.error) return { ok: false, error: parsed.error }
    const currentMeta = getPlanMeta(projectsRef.current)
    const restoredWithHistory = mergeRestoredOverdueMarks(projectsRef.current, parsed.projects)
    const restoredMeta = getPlanMeta(restoredWithHistory)
    const released = releaseTombstonesForRestore(
      currentMeta,
      new Set(parsed.projects.map(project => project.id)),
      new Set(restoredMeta.timeEntries.map(item => item.id)),
      new Set(restoredMeta.focusSessions.map(item => item.id)),
      new Set(restoredMeta.checkinRecords.map(item => item.id)),
      new Set(restoredMeta.checkinTasks.map(item => item.id)),
      new Set(restoredMeta.reviews.map(item => item.id)),
      new Set(restoredMeta.importantDays?.map(item => item.id)),
    )
    const nextMeta = { ...restoredMeta, tombstones: mergeTombstones(restoredMeta.tombstones, released.tombstones) }
    const next = upsertPlanMeta(restoredWithHistory, nextMeta)
    const beforeProjectCount = projectsRef.current.filter(project => !project.isSystem).length
    const noChange = valuesEqual(next, projectsRef.current)
    const commit = commitProjectsTransaction(next)
    if (!commit.ok) return { ok: false, error: commit.error || '恢复失败，当前数据未改变' }
    const afterProjectCount = projectsRef.current.filter(project => !project.isSystem).length
    setActiveProjectId(projectsRef.current.find(project => !project.isSystem && !project.isTemplate)?.id || '')
    setSelectedTask(null)
    notify(noChange ? '当前数据与该副本一致，无需恢复' : commit.cloud === 'pending' ? '副本已恢复，云端同步中' : '副本已恢复')
    return { ok: true, cloud: commit.cloud, noChange, beforeProjectCount, afterProjectCount }
  }

  function openStageSearchResult(project: Project, stage: Stage) {
    setActiveProjectId(project.id)
    setExpandedStages(ids => ids.includes(stage.id) ? ids : [...ids, stage.id])
    setPage('projects')
    setSearch('')
    window.setTimeout(() => {
      const node = document.querySelector<HTMLElement>(`[data-stage-id="${stage.id}"]`)
      node?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
  }
  function templateDraftKeyForUser(): string {
    return `${userRef.current.id || 'local'}`
  }
  function broadcastTimer(kind: TimerBroadcast['kind'], payload: { activeTimer?: ActiveTimer | null; entry?: TimeEntry; entryId?: string; taskId?: string; seconds?: number } = {}) {
    timerChannelRef.current?.postMessage({ sender: tabIdRef.current, sentAt: Date.now(), kind, ...payload })
  }
  function handleTimerBroadcast(message: TimerBroadcast) {
    if (!message || message.sender === tabIdRef.current) return
    if (message.kind === 'timer') {
      const current = getPlanMeta(projectsRef.current).activeTimer
      if (current && new Date(current.startedAt).getTime() > message.sentAt) return
      const incoming = message.activeTimer ?? null
      if (!incoming) {
        updateProjects(prev => updatePlanMeta(prev, meta => meta.activeTimer ? { ...meta, activeTimer: null } : meta))
        return
      }
      const resolved = resolveActiveTimers(null, current, incoming, uid, Date.now())
      updateProjects(prev => {
        let next = updatePlanMeta(prev, meta => ({
          ...meta,
          activeTimer: resolved.activeTimer,
          timeEntries: resolved.archived.length ? [...resolved.archived, ...meta.timeEntries.filter(entry => !resolved.archived.some(item => item.id === entry.id))] : meta.timeEntries,
        }))
        if (resolved.archived.length) next = applyPendingTimerEntries(next)
        return next
      })
      if (resolved.archived.length) notify('检测到另一标签页同时计时，已保留冲突时段')
      return
    }
    if (message.kind === 'finished' && message.entry) {
      const entry = message.entry
      updateProjects(prev => {
        const beforeMeta = getPlanMeta(prev)
        if (beforeMeta.timeEntries.some(item => item.id === entry.id)) return prev
        const beforeTimed = timedHours(beforeMeta.timeEntries, entry.taskId)
        let next = updatePlanMeta(prev, meta => ({ ...meta, activeTimer: null, timeEntries: [entry, ...meta.timeEntries] }))
        next = next.map(project => project.id !== entry.projectId ? project : ({
          ...project,
          stages: project.stages.map(stage => stage.id !== entry.stageId ? stage : ({
            ...stage,
            tasks: stage.tasks.map(task => {
              if (task.id !== entry.taskId) return task
              const manual = manualActualHours(task, beforeMeta.timeEntries)
              return { ...task, manualActualHours: manual, actualHours: totalActualHours(manual, beforeTimed + entry.seconds / 3600, task.focusSeconds ?? 0) }
            }),
          })),
        }))
        return next
      })
      return
    }
    if (message.kind === 'entry-deleted' && message.entryId) {
      updateProjects(prev => {
        const beforeMeta = getPlanMeta(prev)
        const entry = beforeMeta.timeEntries.find(item => item.id === message.entryId)
        if (!entry) return prev
        const beforeTimed = timedHours(beforeMeta.timeEntries, entry.taskId)
        let next = updatePlanMeta(prev, meta => ({ ...meta, timeEntries: meta.timeEntries.filter(item => item.id !== entry.id) }))
        next = next.map(project => project.id !== entry.projectId ? project : ({
          ...project,
          stages: project.stages.map(stage => stage.id !== entry.stageId ? stage : ({
            ...stage,
            tasks: stage.tasks.map(task => {
              if (task.id !== entry.taskId) return task
              const manual = manualActualHours(task, beforeMeta.timeEntries)
              return { ...task, manualActualHours: manual, actualHours: totalActualHours(manual, Math.max(0, beforeTimed - entry.seconds / 3600), task.focusSeconds ?? 0) }
            }),
          })),
        }))
        return next
      })
    }
  }
  function broadcastPomodoro(session: FocusSession | null, next: ActivePomodoro, fromStartedAt: string, fromMode: PomodoroMode) {
    pomodoroChannelRef.current?.postMessage({
      sender: tabIdRef.current, kind: 'phase-completed', fromStartedAt, fromMode, session, next,
    } satisfies PomodoroBroadcast)
  }

  function broadcastPomodoroState(active: ActivePomodoro | null) {
    pomodoroChannelRef.current?.postMessage({
      sender: tabIdRef.current, kind: 'state', active,
    } satisfies PomodoroBroadcast)
  }

  function handlePomodoroBroadcast(message: PomodoroBroadcast) {
    if (!message || message.sender === tabIdRef.current) return
    if (message.kind === 'state') {
      updateProjects(prev => {
        const current = getPlanMeta(prev).activePomodoro
        const incoming = message.active ?? null
        if (!incoming) return current ? updatePlanMeta(prev, value => ({ ...value, activePomodoro: null })) : prev
        if (valuesEqual(current, incoming)) return prev
        return updatePlanMeta(prev, value => ({ ...value, activePomodoro: incoming }))
      })
      return
    }
    if (message.kind !== 'phase-completed' || !message.next) return
    updateProjects(prev => {
      const current = getPlanMeta(prev).activePomodoro
      if (!current || current.startedAt !== message.fromStartedAt || current.mode !== message.fromMode) return prev
      const advanced = updatePlanMeta(prev, value => ({ ...value, activePomodoro: message.next! }))
      return message.session ? applyFocusSession(advanced, message.session) : advanced
    })
  }

  function latestKnownActiveTimer(): ActiveTimer | null {
    const local = getPlanMeta(projectsRef.current).activeTimer
    if (supabase && userRef.current.id && cloudAckProjectsRef.current) {
      const remote = getPlanMeta(cloudAckProjectsRef.current).activeTimer
      if (remote && (!local || remote.startedAt > local.startedAt)) return remote
    }
    return local
  }
  function startTimer(ref: { project: Project; stage: Stage; task: Task }) {
    const run = () => {
      const active = latestKnownActiveTimer()
      if (active) {
        if (active.taskId === ref.task.id) {
          if (!active.runningSince) {
            const now = new Date().toISOString()
            updateProjects(prev => updatePlanMeta(prev, meta => ({
              ...meta,
              activeTimer: { ...active, runningSince: now },
            })))
            broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
            notify('计时已继续')
          } else {
            notify('这个任务的计时器已经在运行')
          }
        } else {
          if (!getPlanMeta(projectsRef.current).activeTimer) {
            updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, activeTimer: active })))
          }
          const running = findTaskRef(projectsRef.current, active.taskId)
          notify(`已有计时器在「${running?.task.title || '其他任务'}」运行，请先结束`)
        }
        return
      }
      const now = new Date().toISOString()
      updateProjects(prev => updatePlanMeta(prev, meta => ({
        ...meta,
        activeTimer: {
          taskId: ref.task.id, projectId: ref.project.id, stageId: ref.stage.id,
          startedAt: now, accumulatedSeconds: 0, runningSince: now, deviceId: tabIdRef.current,
        },
      })))
      broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
      setFocusPanelOpen(true)
      notify(`开始计时：${ref.task.title}`,()=>{
        const timer=getPlanMeta(projectsRef.current).activeTimer
        if(timer?.taskId!==ref.task.id||timer.startedAt!==now) return
        updateProjects(prev=>updatePlanMeta(prev,m=>({...m,activeTimer:null})))
        broadcastTimer('timer',{activeTimer:null})
      })
    }
    const locks = (navigator as Navigator & { locks?: { request: (name: string, callback: () => void) => Promise<void> } }).locks
    if (locks) void locks.request('planflow-active-timer', run).catch(() => run())
    else run()
  }

  function pauseTimer() {
    const timer = getPlanMeta(projectsRef.current).activeTimer
    if (!timer?.runningSince) return
    const now = Date.now()
    const extra = Math.max(0, (now - new Date(timer.runningSince).getTime()) / 1000)
    updateProjects(prev => updatePlanMeta(prev, meta => meta.activeTimer ? ({
      ...meta,
      activeTimer: { ...meta.activeTimer, accumulatedSeconds: meta.activeTimer.accumulatedSeconds + extra, runningSince: null },
    }) : meta))
    broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
    notify('计时已暂停')
  }

  function resumeTimer() {
    const now = new Date().toISOString()
    updateProjects(prev => updatePlanMeta(prev, meta => meta.activeTimer ? ({
      ...meta,
      activeTimer: { ...meta.activeTimer, runningSince: now },
    }) : meta))
    broadcastTimer('timer', { activeTimer: getPlanMeta(projectsRef.current).activeTimer })
    notify('计时已继续')
  }


  function workOptions(){
    return liveProjects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({
      id:t.id,title:t.title,project:p.title,stage:s.title,done:t.status==='done'
    }))))
  }

  function handleWorkCommand(text:string){
    const parsed=command(text)
    if(!parsed) return false
    const hits=rankTasks(workOptions().filter(t=>!parsed.timer||!t.done),parsed.query,planMeta.timeEntries.map(e=>e.taskId))
    if(hits.length===1 && hits[0].score>=3){
      const id=hits[0].t.id
      if(parsed.timer){
        const ref=findTaskRef(projectsRef.current,id)
        if(ref) startTimer(ref)
      } else saveWork(id,parsed.draft)
    } else {
      setWorkText(text)
      setFocusPanelOpen(true)
    }
    return true
  }

  function replaceWork(id:string,entry?:TimeEntry){
    updateProjects(prev=>{
      const before=getPlanMeta(prev).timeEntries
      const old=before.find(e=>e.id===id)
      const taskId=entry?.taskId||old?.taskId
      if(!taskId) return prev
      const rest=before.filter(e=>e.id!==id)
      const timeEntries=entry?[entry,...rest]:rest
      const next=updatePlanMeta(prev,m=>entry?{...m,timeEntries}:addTombstones({...m,timeEntries},[{id,kind:'timeEntry'}],new Date().toISOString()))
      return next.map(p=>({...p,stages:p.stages.map(s=>({...s,tasks:s.tasks.map(t=>{
        if(t.id!==taskId) return t
        const manual=manualActualHours(t,before)
        return {...t,manualActualHours:manual,actualHours:totalActualHours(manual,timedHours(timeEntries,t.id),t.focusSeconds??0)}
      })}))}))
    })
  }

  function saveWork(taskId:string,d:Draft,edit?:string){
    const ref=findTaskRef(projectsRef.current,taskId)
    const span=interval(d)
    if(!ref||!span){notify('请检查任务、日期和用时，结束时间不能晚于现在');return false}
    const {timeEntries,activeTimer}=getPlanMeta(projectsRef.current)
    const old=timeEntries.find(e=>e.id===edit)
    if(edit&&(!old||old.source!=='manual'||old.taskId!==taskId)){notify('记录已变化，请重新打开');return false}
    const conflict=hasConflict(timeEntries,activeTimer,span,!d.start,taskId,edit)
    if(conflict&&!window.confirm('与已有记录时段重叠或可能重复，仍要保存吗？')) return false
    const id=edit||uid()
    const entry:TimeEntry={id,taskId,stageId:ref.stage.id,projectId:ref.project.id,...span,source:'manual',durationOnly:!d.start,note:d.note.trim()}
    replaceWork(id,entry)
    notify(`已记录 ${ref.task.title} · ${formatDuration(span.seconds)}`,()=>{
      const current=getPlanMeta(projectsRef.current).timeEntries.find(e=>e.id===id)
      if(current?.seconds===entry.seconds&&current.startedAt===entry.startedAt&&current.note===entry.note) replaceWork(id,old)
    })
    return true
  }

  function finishTimer() {
    const meta = getPlanMeta(projectsRef.current)
    const timer = meta.activeTimer
    if (!timer) return
    const seconds = elapsedTimerSeconds(timer, Date.now())
    const now = new Date().toISOString()
    const entry: TimeEntry = {
      id: uid(), taskId: timer.taskId, projectId: timer.projectId, stageId: timer.stageId,
      startedAt: timer.startedAt, endedAt: now, seconds,
    }
    updateProjects(prev => {
      const beforeTimed = timedHours(getPlanMeta(prev).timeEntries, timer.taskId)
      let next = updatePlanMeta(prev, current => ({
        ...current,
        activeTimer: null,
        timeEntries: [entry, ...current.timeEntries],
      }))
      next = next.map(project => project.id !== timer.projectId ? project : ({
        ...project,
        stages: project.stages.map(stage => stage.id !== timer.stageId ? stage : ({
          ...stage,
          tasks: stage.tasks.map(task => {
            if (task.id !== timer.taskId) return task
            const manual = manualActualHours(task, getPlanMeta(prev).timeEntries)
            return { ...task, manualActualHours: manual, actualHours: totalActualHours(manual, beforeTimed + seconds / 3600, task.focusSeconds ?? 0) }
          }),
        })),
      }))
      return next
    })
    broadcastTimer('finished', { activeTimer: null, entry })
    notify(`计时结束，累计 ${formatDuration(seconds)}`)
  }

  function deleteTimeEntry(entry: TimeEntry) {
    const ref = findTaskRef(projects, entry.taskId)
    askConfirm({
      title: '删除计时记录',
      message: `将删除「${ref?.task.title || entry.taskTitle || '已删除任务'}」的 ${formatDuration(entry.seconds)} 计时记录，并同步减少该任务的实际耗时。此操作不可撤销。`,
      confirmLabel: '删除记录',
      danger: true,
      onConfirm: () => {
        updateProjects(prev => {
          const beforeMeta = getPlanMeta(prev)
          const beforeTimed = timedHours(beforeMeta.timeEntries, entry.taskId)
          let next = updatePlanMeta(prev, meta => addTombstones({ ...meta, timeEntries: meta.timeEntries.filter(item => item.id !== entry.id) }, [{ id: entry.id, kind: 'timeEntry' }], new Date().toISOString()))
          next = next.map(project => project.id !== entry.projectId ? project : ({
            ...project,
            stages: project.stages.map(stage => stage.id !== entry.stageId ? stage : ({
              ...stage,
              tasks: stage.tasks.map(task => {
                if (task.id !== entry.taskId) return task
                const manual = manualActualHours(task, beforeMeta.timeEntries)
                return { ...task, manualActualHours: manual, actualHours: totalActualHours(manual, Math.max(0, beforeTimed - entry.seconds / 3600), task.focusSeconds ?? 0) }
              }),
            })),
          }))
          return next
        })
        broadcastTimer('entry-deleted', { entryId: entry.id, taskId: entry.taskId, seconds: entry.seconds })
        notify('计时记录已删除，实际耗时已更新')
      },
    })
  }

  function pomodoroMinutes(mode: PomodoroMode) {
    return phaseMinutes(mode, getPlanMeta(projectsRef.current).pomodoroSettings)
  }

  function playPomodoroChime() {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) return
      pomodoroAudio ??= new Ctx()
      const ctx = pomodoroAudio
      if (ctx.state === 'suspended') void ctx.resume()
      const start = ctx.currentTime
      ;[0, 0.2].forEach((offset, index) => {
        const oscillator = ctx.createOscillator()
        const gain = ctx.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.value = index === 0 ? 880 : 1174
        gain.gain.setValueAtTime(0.0001, start + offset)
        gain.gain.exponentialRampToValueAtTime(0.16, start + offset + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.18)
        oscillator.connect(gain)
        gain.connect(ctx.destination)
        oscillator.start(start + offset)
        oscillator.stop(start + offset + 0.2)
      })
    } catch {
      // Sound is a progressive enhancement;计时本身不受影响。
    }
  }

  function announcePomodoro(fromMode: PomodoroMode, nextMode: PomodoroMode, message: string) {
    notify(message)
    if (!isAndroidApp || !document.hidden) playPomodoroChime()
    if (isAndroidApp || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    try {
      const title = fromMode === 'focus'
        ? nextMode === 'long' ? '开始长休息' : '开始短休息'
        : '开始专注'
      new Notification(title, { body: message, tag: 'planflow-pomodoro' })
    } catch {
      // 通知失败时保留站内 Toast 和提示音。
    }
  }

  function startPomodoro(task?: Task) {
    if (activePomodoro) { notify('已有番茄钟在进行，请先暂停、跳过或重置'); return }
    const settings = getPlanMeta(projectsRef.current).pomodoroSettings
    const taskRef = task ? findTaskRef(projects, task.id) : null
    const active = createActivePomodoro('focus', 0, settings, {
      taskId: taskRef?.task.id,
      deviceId: tabIdRef.current,
      sessionId: uid(),
    })
    updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, activePomodoro: active })))
    broadcastPomodoroState(active)
    setFocusPanelOpen(true)
    playPomodoroChime()
    notify(`开始专注 ${settings.focusMinutes} 分钟`)
  }

  function pausePomodoro() {
    const active = getPlanMeta(projectsRef.current).activePomodoro
    if (!active?.endsAt) return
    const remaining = Math.max(0, Math.ceil((new Date(active.endsAt).getTime() - Date.now()) / 1000))
    if (remaining <= 0) { completePomodoroPhase(); return }
    updateProjects(prev => updatePlanMeta(prev, meta => meta.activePomodoro ? ({
      ...meta,
      activePomodoro: { ...meta.activePomodoro, endsAt: null, remainingSeconds: remaining },
    }) : meta))
    broadcastPomodoroState(getPlanMeta(projectsRef.current).activePomodoro)
    notify('番茄钟已暂停')
  }

  function resumePomodoro() {
    const active = getPlanMeta(projectsRef.current).activePomodoro
    if (!active || active.endsAt !== null) return
    updateProjects(prev => updatePlanMeta(prev, meta => meta.activePomodoro ? ({
      ...meta,
      activePomodoro: {
        ...meta.activePomodoro,
        endsAt: new Date(Date.now() + (meta.activePomodoro.remainingSeconds ?? 0) * 1000).toISOString(),
        remainingSeconds: null,
      },
    }) : meta))
    broadcastPomodoroState(getPlanMeta(projectsRef.current).activePomodoro)
    notify('番茄钟已继续')
  }

  function recordFocusSession(active: ActivePomodoro, completed: boolean, seconds: number) {
    const now = new Date().toISOString()
    const safeSeconds = Math.max(0, Math.round(seconds))
    const ref = active.taskId ? findTaskRef(projectsRef.current, active.taskId) : null
    const session: FocusSession = {
      id: active.sessionId ?? uid(), mode: active.mode, startedAt: active.startedAt, endedAt: now,
      minutes: safeSeconds > 0 ? Math.max(1, Math.round(safeSeconds / 60)) : 0,
      seconds: safeSeconds,
      creditedSeconds: active.mode === 'focus' && active.taskId ? safeSeconds : 0,
      completed,
      ...(active.taskId ? { taskId: active.taskId } : {}),
      ...(ref ? { projectId: ref.project.id, stageId: ref.stage.id, taskTitle: ref.task.title, projectTitle: ref.project.title, stageTitle: ref.stage.title } : {}),
    }
    return session
  }

  /** 自然结束当前阶段：记录完成，并按状态机自动进入下一阶段。 */
  function completePomodoroPhase() {
    const meta = getPlanMeta(projectsRef.current)
    const active = meta.activePomodoro
    if (!active) return
    const settings = meta.pomodoroSettings
    const minutes = active.minutes ?? phaseMinutes(active.mode, settings)
    const seconds = Math.max(0, Math.round(minutes * 60))
    const session = recordFocusSession(active, true, seconds)
    const transition = nextPhase(active.mode, active.cycleFocusCount ?? 0, settings)
    const next = createActivePomodoro(transition.mode, transition.cycleFocusCount, settings, {
      taskId: active.taskId,
      deviceId: tabIdRef.current,
      sessionId: uid(),
    })
    updateProjects(prev => {
      const current = getPlanMeta(prev).activePomodoro
      if (!current || current.startedAt !== active.startedAt || current.mode !== active.mode) return prev
      const advanced = updatePlanMeta(prev, value => ({ ...value, activePomodoro: next }))
      return applyFocusSession(advanced, session)
    })
    broadcastPomodoro(session, next, active.startedAt, active.mode)
    const nextMinutes = phaseMinutes(transition.mode, settings)
    announcePomodoro(
      active.mode,
      transition.mode,
      active.mode === 'focus'
        ? `专注完成 ${minutes} 分钟，开始${phaseLabel(transition.mode)} ${nextMinutes} 分钟`
        : `休息结束，开始专注 ${nextMinutes} 分钟`,
    )
  }

  /** 提前结束会记录本次专注（未完成），并计入轮次；跳过不记录、不计轮次。 */
  function endPomodoro(reason: 'early' | 'skip') {
    const meta = getPlanMeta(projectsRef.current)
    const active = meta.activePomodoro
    if (!active) return
    const settings = meta.pomodoroSettings
    const seconds = activeFocusSeconds(active, Date.now())
    const session = reason === 'early' && active.mode === 'focus' && seconds > 0
      ? recordFocusSession(active, false, seconds)
      : null
    const transition = nextPhase(active.mode, active.cycleFocusCount ?? 0, settings, { countFocus: reason === 'early' && seconds > 0 })
    const next = createActivePomodoro(transition.mode, transition.cycleFocusCount, settings, {
      taskId: active.taskId,
      deviceId: tabIdRef.current,
      sessionId: uid(),
    })
    updateProjects(prev => {
      const current = getPlanMeta(prev).activePomodoro
      if (!current || current.startedAt !== active.startedAt || current.mode !== active.mode) return prev
      const advanced = updatePlanMeta(prev, value => ({ ...value, activePomodoro: next }))
      return session ? applyFocusSession(advanced, session) : advanced
    })
    broadcastPomodoro(session, next, active.startedAt, active.mode)
    notify(reason === 'early' ? `已提前结束，进入${phaseLabel(transition.mode)}` : `已跳过，进入${phaseLabel(transition.mode)}`)
  }

  function resetPomodoro() {
    updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, activePomodoro: null })))
    broadcastPomodoroState(null)
    notify('已重置番茄钟，本次不记录')
  }

  async function requestPomodoroNotifications() {
    if (isAndroidApp) {
      try { setNotificationPermission(await requestClockPermission()) }
      catch { notify('请检查 Android 通知权限') }
      return
    }
    if (typeof Notification === 'undefined') { notify('当前浏览器不支持系统通知'); return }
    try {
      const permission = await Notification.requestPermission()
      setNotificationPermission(permission)
      notify(permission === 'granted' ? '系统提醒已开启' : permission === 'denied' ? '通知被浏览器阻止，阶段切换仍会播放提示音' : '未开启系统通知')
    } catch {
      notify('无法请求通知权限，阶段切换仍会播放提示音')
    }
  }

  function updatePomodoroSettings(settings: PomodoroSettings) {
    const safe = normalizePomodoroSettings(settings)
    updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, pomodoroSettings: safe })))
    notify('番茄钟设置已保存')
  }

  function rescheduleTaskDueDate(ref: { p: Project; s: Stage; t: Task }, date: string): { ok: boolean; error?: string } {
    if (!isDateString(date)) {
      const message = '请选择有效的截止日期'
      notify(message)
      return { ok: false, error: message }
    }
    const project = projectsRef.current.find(item => item.id === ref.p.id)
    const stage = project?.stages.find(item => item.id === ref.s.id)
    const task = stage?.tasks.find(item => item.id === ref.t.id)
    if (!project || !stage || !task) {
      const message = '任务已不存在，请刷新后重试'
      notify(message)
      return { ok: false, error: message }
    }
    if (task.dueDate === date) return { ok: true }
    const next = { ...task, dueDate: date }
    const error = taskTimeError(next, {
      projectStart: project.startDate, projectEnd: project.endDate,
      stageStart: stage.startDate, stageEnd: stage.endDate,
    })
    if (error) {
      notify(error)
      return { ok: false, error }
    }
    patchTask(project.id, stage.id, task.id, () => next)
    notify(`截止日期已改为 ${fmt(date)}`)
    return { ok: true }
  }

  function scheduleTask(ref: { p: Project; s: Stage; t: Task }, start: string, end: string, slot?: PlannedSlot, locked?:boolean): { ok: boolean; error?: string } {
    if (findTaskRef(projectsRef.current,ref.t.id)?.task.status === 'done') return {ok:false,error:'已完成任务不能调整排期'}
    if (!start && !end) {
      patchTask(ref.p.id, ref.s.id, ref.t.id, task => slot ? removeTaskSlot(task, slot) : withTaskSlots(task, []))
      notify(slot ? '已取消该时间段' : '已清除任务计划时间')
      return { ok: true }
    }
    if (!isDateTimeLocal(start) || !isDateTimeLocal(end)) return { ok: false, error: '日期或时间格式无效' }
    const startMs = new Date(start).getTime()
    const endMs = new Date(end).getTime()
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return { ok: false, error: '结束时间必须晚于开始时间' }
    const conflict = findScheduleConflict(liveProjects, ref.t, start, end, slot)
    if (conflict) return { ok: false, error: conflict }
    patchTask(ref.p.id, ref.s.id, ref.t.id, task => {
      const next=slot ? replaceTaskSlot(task, slot, start, end) : addTaskSlot(task, start, end)
      if(locked!==undefined) next.timeLocked=locked
      return next
    })
    notify(isAndroidApp && ref.t.reminderEnabled===false ? '已安排时间，任务提醒已关闭，可在任务编辑中开启' : slot ? '任务时间段已更新' : '任务已加入每日计划')
    return { ok: true }
  }

  function autoSummarizeReview() {
    const summary = weeklyReviewSummary(workProjects, today)
    setReviewForm(current => ({
      ...current,
      done: current.done.trim() ? current.done : summary.done,
      unfinished: current.unfinished.trim() ? current.unfinished : summary.unfinished,
      next: current.next.trim() ? current.next : summary.next,
    }))
    notify('已填入本周汇总，可继续编辑')
  }

  function resetReviewForm() {
    setReviewForm({ done: '', unfinished: '', reasons: '', next: '', projectId: '' })
  }

  function saveReview() {
    if (![reviewForm.done, reviewForm.unfinished, reviewForm.reasons, reviewForm.next].some(value => value.trim())) { notify('请至少填写一项复盘内容'); return }
    const now = new Date().toISOString()
    const project = reviewForm.projectId ? workProjects.find(item => item.id === reviewForm.projectId) : undefined
    updateProjects(prev => updatePlanMeta(prev, meta => {
      const review: Review = { id: uid(), weekStart: weekStartOf(today), done: reviewForm.done, unfinished: reviewForm.unfinished, reasons: reviewForm.reasons, next: reviewForm.next, createdAt: now, updatedAt: now, ...(project ? { projectId: project.id, projectTitle: project.title } : {}) }
      return { ...meta, reviews: [review, ...meta.reviews] }
    }))
    resetReviewForm()
    notify('本周复盘已保存')
  }

  function updateReview(id: string, form: { done: string; unfinished: string; reasons: string; next: string; projectId: string }) {
    const project = form.projectId ? workProjects.find(item => item.id === form.projectId) : undefined
    updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, reviews: meta.reviews.map(review => {
      if (review.id !== id) return review
      const keepSnapshot = !project && form.projectId && review.projectId === form.projectId
      return {
        ...review,
        done: form.done, unfinished: form.unfinished, reasons: form.reasons, next: form.next,
        updatedAt: new Date().toISOString(),
        ...(project ? { projectId: project.id, projectTitle: project.title } : keepSnapshot ? {} : { projectId: undefined, projectTitle: undefined }),
      }
    }) })))
    notify('复盘已更新')
  }

  function deleteReview(id: string) {
    askConfirm({
      title: '删除复盘',
      message: '将删除这条周复盘记录。此操作不可撤销。',
      confirmLabel: '删除复盘',
      danger: true,
      onConfirm: () => {
        const now = new Date().toISOString()
        updateProjects(prev => updatePlanMeta(prev, meta => addTombstones({ ...meta, reviews: meta.reviews.filter(review => review.id !== id) }, [{ id, kind: 'review' }], now)))
        notify('复盘已删除')
      },
    })
  }

  function saveCheckinTask(form: CheckinForm, id?: string) {
    const rangeError = dateRangeError(form.startDate, form.endDate)
    if (rangeError) { notify(rangeError); return }
    const now = new Date().toISOString()
    updateProjects(prev => updatePlanMeta(prev, meta => {
      if (id) return { ...meta, checkinTasks: meta.checkinTasks.map(task => task.id === id ? { ...task, ...form, reminderRescheduledAt: rescheduleCheckin(task,form.reminderTime,new Date(now)), updatedAt: now } : task) }
      const task: CheckinTask = { id: uid(), ...form, createdAt: now }
      return { ...meta, checkinTasks: [task, ...meta.checkinTasks] }
    }))
    notify(id ? '常驻任务已更新' : '常驻任务已创建')
  }
  function deleteCheckinTask(task: CheckinTask) {
    const count = planMeta.checkinRecords.filter(record => record.taskId === task.id).length
    askConfirm({
      title: '删除常驻任务',
      message: `将删除常驻任务「${task.title}」及其 ${count} 条打卡记录。此操作不可撤销。`,
      confirmLabel: '删除常驻任务', danger: true,
      onConfirm: () => {
        const now = new Date().toISOString()
        updateProjects(prev => {
          const result = deleteCheckinTaskFromDocument(prev, task.id, now)
          return result.ok ? result.value.projects : prev
        })
        notify('常驻任务已删除')
      },
    })
  }
  function checkIn(task: CheckinTask, action: 'record' | 'cancel' = 'record') {
    const now = new Date()
    const day = checkinDayInfo(now)
    const meta = getPlanMeta(projectsRef.current)
    const current = meta.checkinTasks.find(item => item.id === task.id)
    if (!current) { notify('该打卡任务已删除'); return }
    if (!isCheckinActive(current, day.date)) { notify('今天不在该任务的有效日期范围'); return }
    const records = meta.checkinRecords.filter(record => record.taskId === current.id && record.date === day.date)
    const reached = checkinLimitReached(current, records.length)
    if (action === 'cancel') {
      if (!reached) { notify('打卡状态已变化，请重新查看'); return }
      // Switching from multiple to single must never erase all earlier records.
      const latest = records.reduce((a,b)=>Date.parse(b.checkedAt)>Date.parse(a.checkedAt)?b:a)
      removeCheckinRecord(latest.id)
      notify(`已取消本次打卡：${current.title}`)
      return
    }
    if (reached) { notify('今日已打卡'); return }
    updateProjects(prev => updatePlanMeta(prev, meta => ({ ...meta, checkinRecords: [{ id: uid(), taskId: task.id, ...day, checkedAt: now.toISOString() }, ...meta.checkinRecords] })))
    notify(`已打卡：${task.title}`)
  }
  function removeCheckinRecord(id: string) {
    const now = new Date().toISOString()
    updateProjects(prev => updatePlanMeta(prev, meta => addTombstones({
      ...meta, checkinRecords: meta.checkinRecords.filter(item => item.id !== id),
    }, [{ id, kind: 'checkinRecord' }], now)))
  }
  function deleteCheckinRecord(record: CheckinRecord) {
    const task = planMeta.checkinTasks.find(item => item.id === record.taskId)
    askConfirm({
      title: '删除打卡记录',
      message: `将删除「${task?.title || '常驻任务'}」在 ${record.date} ${new Date(record.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})} 的打卡记录。此操作不可撤销。`,
      confirmLabel: '删除记录', danger: true,
      onConfirm: () => { removeCheckinRecord(record.id); notify('打卡记录已删除') },
    })
  }
  function duplicateDemo(p: Project) { const copy = duplicateProject(p, uid, '（我的副本）'); updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); notify('已复制为自己的项目') }

  useEffect(() => {
    if (supabase && userEmail && cloudLoadStatus !== 'ready') return
    const userId = userRef.current.id
    const legacy = loadStoredReviews(userId)
    if (legacy.length === 0) return
    if (getPlanMeta(projectsRef.current).legacyReviewsMigrated) return
    updateProjects(prev => migrateLegacyReviews(prev, legacy))
    notify('已将浏览器中的旧复盘迁移到当前账号数据')
  }, [userEmail, cloudLoadStatus])

  const todayTasks = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && (x.t.dueDate === today || (x.t.dueDate && x.t.dueDate < today))), [liveProjects, today])
  const upcoming = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && x.t.dueDate && x.t.dueDate > today).sort((a,b) => a.t.dueDate.localeCompare(b.t.dueDate)), [liveProjects, today])
  const totals = liveProjects.reduce((a,p) => ({ tasks: a.tasks + allTasks(p).length, done: a.done + doneCount(p) }), { tasks: 0, done: 0 })
  const filteredProjects = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return workProjects.filter(p => {
      if (!keyword) return true
      const own = `${p.title} ${p.description} ${p.category} ${p.notes ?? ''}`.toLowerCase().includes(keyword)
      const stageMatch = p.stages.some(stage => `${stage.title} ${stage.description}`.toLowerCase().includes(keyword))
      const taskMatch = p.stages.some(stage => stage.tasks.some(task => `${task.title} ${task.description} ${(task.tags ?? []).join(' ')} ${subtaskSearchText(task.subtasks)}`.toLowerCase().includes(keyword)))
      return own || stageMatch || taskMatch
    })
  }, [workProjects, search])
  const searchStages = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return []
    return workProjects.flatMap(p => p.stages.map(s => ({ p, s })))
      .filter(x => `${x.s.title} ${x.s.description}`.toLowerCase().includes(keyword))
      .slice(0, 6)
  }, [workProjects, search])
  const searchTasks = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return []
    return taskProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t }))))
      .filter(x => `${x.s.title} ${x.s.description} ${x.t.title} ${x.t.description} ${(x.t.tags ?? []).join(' ')} ${subtaskSearchText(x.t.subtasks)}`.toLowerCase().includes(keyword))
      .slice(0, 10)
  }, [taskProjects, search])
  const reminders = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t }))))
    .filter(x => taskReminderKind(x.t, today, planMeta.reminderSettings))
    .sort((a, b) => {
      const aDue = a.t.dueDate || '9999-12-31'
      const bDue = b.t.dueDate || '9999-12-31'
      return aDue.localeCompare(bDue) || a.t.title.localeCompare(b.t.title, 'zh-CN')
    }), [liveProjects, today, planMeta.reminderSettings])
  useEffect(() => {
    const interval = window.setInterval(() => setNowTick(Date.now()), 60000)
    return () => window.clearInterval(interval)
  }, [])
  const localMinute = new Date(nowTick).toTimeString().slice(0,5)
  const pageReminders = useMemo(() => collectPushReminders(projects, today, {localTime:localMinute, pagesOnly:true})
    .flatMap(item => 'body' in item ? [item] : []), [projects,today,localMinute])
  const [dayPanel,openDay] = useState<DayPanel|null>(null)
  useEffect(()=>openDay(null),[cloudUserId])
  const days = planMeta.importantDays ?? []
  const [planningPrompt,setPlanningPrompt]=useState('')
  useEffect(()=>{ if(page==='assistant') setPlanningPrompt('') },[page])
  const advice=useMemo(()=>page==='home'?insights(projects,today):undefined,[projects,today,page])
  const activeDays = days.filter(d=>!d.archived)
  const dayMatches = search.trim()?activeDays.filter(d=>d.title.toLowerCase().includes(search.trim().toLowerCase())).slice(0,5):[]
  const dayAlerts = activeDays.filter(d=>timing(d,today).reminder)
  const reminderCount = reminders.length + pageReminders.length + dayAlerts.length
  function saveDay(id:string,change:Partial<ImportantDay>|null,create=false) {
    const updatedAt=new Date().toISOString()
    updateProjects(prev=>updatePlanMeta(prev,meta=>{
      const current=meta.importantDays??[]
      if(!change) return addTombstones({...meta,importantDays:current.filter(d=>d.id!==id)},[{kind:'importantDay',id}],updatedAt)
      const importantDays=create?[...current,{...change,id,updatedAt} as ImportantDay]:current.map(d=>d.id===id?{...d,...change,updatedAt}:d)
      return {...meta,importantDays}
    }))
  }
  function dayLink(d:ImportantDay, label:string) {
    return <button key={d.id} className="id-link" onClick={e=>{e.stopPropagation();openDay({id:d.id,view:'detail'})}}><span>{d.icon} {d.title}</span><strong>{label}</strong></button>
  }
  function calendarDays(includeHidden:boolean,date:string,display?:'marker'|'multiple',onMarker?:(multiple:boolean)=>void) {
    const matches=activeDays.filter(d=>(includeHidden||d.showOnCalendar)&&occurrence(d,date)===date)
    if(!matches.length) return null
    if (display==='multiple') return matches.length>1?matches.map(d=>dayLink(d,timing(d,today).label)):null
    if (!display) return matches.map(d=>dayLink(d,date===today?'今天':date.slice(5)))
    const marker=matches.find(d=>d.pinned&&d.icon)??matches.find(d=>d.icon)
    const summary=matches.map(d=>d.title).join('、')
    return <button type="button" className="month-day-marker" aria-label={'重要日：'+summary} title={summary} onClick={e=>{
      e.stopPropagation()
      onMarker?.(matches.length>1)
      if(matches.length===1) openDay({id:matches[0].id,view:'detail'})
    }}>{marker?.icon||<i/>}</button>
  }
  const linkedDays=activeDays.filter(d=>d.projectId&&d.projectId===activeProject?.id).sort((a,b)=>rank(a,today)-rank(b,today))

  const filteredActiveTasks = useMemo(() => {
    if (!activeProject) return []
    const keyword = search.trim().toLowerCase()
    return activeProject.stages.flatMap(stage => stage.tasks.map(task => ({ stage, task }))).filter(({ task }) => {
      if (taskFilter.status !== 'all' && task.status !== taskFilter.status) return false
      if (taskFilter.priority !== 'all' && task.priority !== taskFilter.priority) return false
      if (taskFilter.tag.trim() && !(task.tags ?? []).some(tag => tag.toLowerCase().includes(taskFilter.tag.trim().toLowerCase()))) return false
      if (keyword && !`${task.title} ${task.description} ${(task.tags ?? []).join(' ')}`.toLowerCase().includes(keyword)) return false
      return true
    })
  }, [activeProject, taskFilter, search])
  const displayStages = useMemo(() => activeProject ? activeProject.stages.map(stage => ({ ...stage, tasks: filteredActiveTasks.filter(item => item.stage.id === stage.id).map(item => item.task) })) : [], [activeProject, filteredActiveTasks])
  const activeTimer = planMeta.activeTimer
  const activePomodoro = planMeta.activePomodoro
  const activeTimerRef = useMemo(() => activeTimer ? findTaskRef(projects, activeTimer.taskId) : null, [projects, activeTimer])
  const timerSeconds = activeTimer ? elapsedTimerSeconds(activeTimer, nowTick) : 0
  const pomodoroRemaining = activePomodoro
    ? (activePomodoro.endsAt ? Math.max(0, Math.ceil((new Date(activePomodoro.endsAt).getTime() - nowTick) / 1000)) : Math.max(0, activePomodoro.remainingSeconds ?? 0))
    : 0
  const pomodoroFinishingRef = useRef(false)

  useEffect(() => {
    if (!activeTimer && !activePomodoro) return
    setNowTick(Date.now())
    const interval = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [Boolean(activeTimer), Boolean(activePomodoro)])

  // Background tabs throttle intervals; a one-shot timeout at the exact target
  // end time keeps the phase transition prompt when the browser allows it.
  useEffect(() => {
    if (!activePomodoro?.endsAt) return
    const delay = Math.max(0, new Date(activePomodoro.endsAt).getTime() - Date.now()) + 40
    const timeout = window.setTimeout(() => setNowTick(Date.now()), Math.min(delay, 2147483647))
    return () => window.clearTimeout(timeout)
  }, [activePomodoro?.endsAt])

  useEffect(() => {
    const refresh = () => { if (!document.hidden) setNowTick(Date.now()) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    if (!activePomodoro?.endsAt || nowTick < new Date(activePomodoro.endsAt).getTime()) return
    if (pomodoroFinishingRef.current) return
    pomodoroFinishingRef.current = true
    completePomodoroPhase()
    window.setTimeout(() => { pomodoroFinishingRef.current = false }, 0)
  }, [nowTick, activePomodoro])

  const cloudSession = Boolean(supabase && userEmail)
  const draftUnsynced = cloudSession && (draftPending || cloudRepairPending)
  const syncBusy = cloudSession
    ? cloudLoadStatus === 'loading' || cloudStatus === 'saving'
    : false
  const baseSyncLabel = !supabase
    ? localStatus === 'error' ? '保存失败' : localStatus === 'saved' ? '已保存' : '本地保存'
    : !userEmail
      ? localStatus === 'error' ? '保存失败' : '本地保存'
      : conflict || tabConflict || localSourceConflict || cloudLoadStatus === 'conflict'
        ? '同步待处理'
        : offline
          ? draftUnsynced ? '离线·待同步' : '离线'
          : localStatus === 'error'
            ? '本地保存失败'
            : cloudLoadStatus === 'loading'
              ? '加载云端'
              : cloudLoadStatus === 'error'
                ? '加载失败'
                : cloudStatus === 'error'
                  ? '同步失败'
                  : remoteUpdateAvailable
                    ? '云端有更新'
                    : draftUnsynced
                      ? '待同步'
                      : cloudStatus === 'saving'
                        ? '同步中'
                        : cloudStatus === 'saved'
                          ? '已同步'
                          : '已同步'
  const realtimeLabel = cloudSession && (realtimeStatus === 'error' || realtimeStatus === 'closed')
    ? '实时中断'
    : cloudSession && realtimeStatus === 'connecting'
      ? '实时重连'
      : ''
  const syncLabelText = realtimeLabel ? `${baseSyncLabel} · ${realtimeLabel}` : baseSyncLabel
  const syncClickable = cloudSession
    ? Boolean(conflict) || Boolean(tabConflict) || Boolean(localSourceConflict) || cloudLoadStatus === 'conflict' || cloudLoadStatus === 'error' || cloudStatus === 'error' || draftUnsynced || remoteUpdateAvailable || offline || realtimeStatus === 'error' || realtimeStatus === 'closed'
    : localStatus === 'error'
  const syncError = cloudSession
    ? localStatus === 'error' || cloudLoadStatus === 'error' || cloudStatus === 'error' || realtimeStatus === 'error' || realtimeStatus === 'closed'
    : localStatus === 'error'

  const protectedStorageKeys: Record<string, string> = {
    'planflow-v1-projects': '当前主数据',
  }
  if (userRef.current.id) {
    protectedStorageKeys[CLOUD_ACK_PREFIX + userRef.current.id] = '云端同步基准'
    if (draftPending || draftRef.current) {
      protectedStorageKeys[CLOUD_DRAFT_PREFIX + userRef.current.id] = '当前账号待同步草稿'
      protectedStorageKeys[`${CLOUD_EMERGENCY_PREFIX}${userRef.current.id}:${tabIdRef.current}`] = '当前标签页未处理副本'
    }
  }

  function backupConflictSource(raw: string, label: 'cloud' | 'local', name: string): boolean {
    const key = saveRawBackup(raw, CONFLICT_BACKUP_PREFIX)
    const downloaded = downloadText(raw, `planflow-conflict-${label}-${today}.json`)
    if (key || downloaded) return true
    notify(`${name}原始数据备份失败，已取消操作`)
    return false
  }

  function closeConflictUi() {
    setConflict(null)
    setConflictOpen(false)
    setConflictConfirm(false)
    cloudLoadStatusRef.current = 'ready'
    setCloudLoadStatus('ready')
    savePausedRef.current = false
  }

  function backupProjectList(list: Project[], label: 'cloud' | 'local', name: string): boolean {
    return backupConflictSource(JSON.stringify(list), label, name)
  }

  function replaceLocalProjects(next: Project[], message: string) {
    const payload = JSON.stringify(next)
    revRef.current += 1
    projectsRef.current = next
    lastObservedRef.current = payload
    localSnapshotRef.current = payload
    localTabConflictRef.current = false
    setLocalTabConflict(null)
    setProjects(next)
    const saved = saveProjects(next)
    setLocalStatus(saved.ok ? 'saved' : 'error')
    if (!saved.ok) notify(`本地保存失败：${saved.error || '浏览器存储不可用'}`)
    else notify(message)
  }

  function resolveLocalTabUseIncoming() {
    if (!localTabConflict) return
    replaceLocalProjects(localTabConflict.incoming, '已使用另一标签页的数据')
  }

  function resolveLocalTabKeepLocal() {
    if (!localTabConflict) return
    replaceLocalProjects(projectsRef.current, '已保留本标签页的数据')
  }

  function resolveLocalTabKeepBoth() {
    if (!localTabConflict) return
    const merged = mergeKeepingBoth(null, projectsRef.current, localTabConflict.incoming, uid, '（另一标签页副本）')
    replaceLocalProjects(merged, '已保留双方数据，冲突项生成副本')
  }

  function resolveKeepLocal() {
    if (!conflict) return
    const remoteRaw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    if (!backupConflictSource(remoteRaw, 'cloud', '云端')) return
    const version = conflict.remoteVersion ?? cloudBaseVersionRef.current
    const guarded = applyTombstonesToProjects(conflict.local, getPlanMeta(conflict.remote))
    persistAck(version, conflict.remoteUpdatedAt, conflict.remote)
    applyLocalProjects(guarded, { baseVersion: version, bumpRev: true, writeDraft: true, status: 'saved' })
    closeConflictUi()
    queueCloudSave(guarded, version, { bumpRev: false })
    notify('已备份云端原始数据；已保留本地修改，正在上传')
  }

  function backupAndDiscardDrafts(local: Project[]): boolean {
    const userId = userRef.current.id
    if (!userId) return true
    const shared = readDraft(userId).draft
    if (shared && !valuesEqual(shared.projects, local) && !backupProjectList(shared.projects, 'local', '账号草稿')) return false
    const emergency = readEmergencyDraft(userId, tabIdRef.current).draft
    if (emergency && !valuesEqual(emergency.projects, local) && !backupProjectList(emergency.projects, 'local', '本标签页草稿')) return false
    discardLocalCloudDrafts()
    return true
  }

  /**
   * After keeping both sides, the merged result is written to the shared draft.
   * The pre-merge emergency copy of this tab must not survive: on reload it
   * carries an older baseVersion and would be mistaken for a fresh conflict.
   */
  function discardMergedEmergency(merged: Project[], backedUp: Project[]) {
    const userId = userRef.current.id
    if (!userId) return
    const emergency = readEmergencyDraft(userId, tabIdRef.current).draft
    if (!emergency) return
    const shared = readDraft(userId).draft
    if (!shared || !valuesEqual(shared.projects, merged)) return
    if (!valuesEqual(emergency.projects, merged) && !valuesEqual(emergency.projects, backedUp)) {
      if (!backupProjectList(emergency.projects, 'local', '本标签页旧草稿')) return
    }
    try {
      getStorage()?.removeItem(`${CLOUD_EMERGENCY_PREFIX}${userId}:${tabIdRef.current}`)
    } catch {
      // ignore
    }
  }

  function resolveUseCloud() {
    if (!conflict) return
    if (!backupProjectList(conflict.local, 'local', '本地')) return
    if (!backupAndDiscardDrafts(conflict.local)) return
    const version = conflict.remoteVersion ?? cloudBaseVersionRef.current
    const raw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    const guarded = applyTombstonesToProjects(conflict.remote, getPlanMeta(conflict.local))
    if (conflict.repaired && valuesEqual(guarded, conflict.remote)) applyRepairedCloud(guarded, raw, version, conflict.remoteUpdatedAt)
    else applyCloudSnapshot(guarded, version, conflict.remoteUpdatedAt)
    if (!valuesEqual(guarded, conflict.remote)) queueCloudSave(guarded, version, { bumpRev: false })
    closeConflictUi()
    notify('已备份本地原始数据；已使用云端数据')
  }

  function resolveKeepBoth() {
    if (!conflict) return
    if (!backupProjectList(conflict.local, 'local', '本地')) return
    const remoteRaw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    if (!backupConflictSource(remoteRaw, 'cloud', '云端')) return
    const version = conflict.remoteVersion ?? cloudBaseVersionRef.current
    const merged = mergeKeepingBoth(conflict.base, conflict.local, conflict.remote, uid, `（副本 ${today}）`)
    const mergedEqualsRemote = sameProjectDocument(merged, conflict.remote)
    const mergedEqualsStableBase = Boolean(conflict.base)
      && sameProjectDocument(merged, conflict.base!)
      && sameProjectDocument(conflict.remote, conflict.base!)
    if (mergedEqualsRemote || mergedEqualsStableBase) {
      if (!backupAndDiscardDrafts(conflict.local)) return
      applyCloudSnapshot(conflict.remote, version, conflict.remoteUpdatedAt)
      closeConflictUi()
      notify('合并结果与云端一致，未产生上传')
      return
    }
    const userId = userRef.current.id
    if (userId) adoptDraftStamp(userId)
    persistAck(version, conflict.remoteUpdatedAt, conflict.remote)
    applyLocalProjects(merged, { baseVersion: version, bumpRev: true, writeDraft: true, status: 'saved' })
    discardMergedEmergency(merged, conflict.local)
    closeConflictUi()
    queueCloudSave(merged, version, { bumpRev: false })
    notify('已备份双方数据；已保留两份内容并上传')
  }

  function dismissConflict() {
    setConflictOpen(false)
    setConflictConfirm(false)
    notify('已暂停云端同步，可点击同步状态重新处理')
  }

  function resolveTabKeepLocal() {
    if (!tabConflict) return
    const userId = userRef.current.id
    if (!userId) return
    if (!backupProjectList(tabConflict.other.projects, 'cloud', '另一标签页')) return
    const next = projectsRef.current
    const result = writeDraft({
      schemaVersion: 1,
      userId,
      baseVersion: cloudBaseVersionRef.current,
      localRev: revRef.current,
      savedAt: '',
      writerTabId: tabIdRef.current,
      stamp: '',
      projects: next,
    }, tabConflict.other.stamp)
    if (!result.ok || !result.draft) {
      notify('保存本标签页草稿失败，请重试')
      return
    }
    draftRef.current = result.draft
    draftStampRef.current = result.draft.stamp
    draftErrorNotifiedRef.current = false
    savePausedRef.current = false
    setTabConflict(null)
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    setLocalStatus('saved')
    setDraftPending(true)
    if (isCloudDirty()) queueCloudSave(next, cloudBaseVersionRef.current, { bumpRev: false })
    else setCloudStatus('saved')
    notify('已备份另一标签页草稿；已保留本标签页修改')
  }

  function resolveTabUseOther() {
    if (!tabConflict) return
    if (!backupProjectList(projectsRef.current, 'local', '本标签页')) return
    const other = tabConflict.other
    draftRef.current = other
    draftStampRef.current = other.stamp
    cloudBaseVersionRef.current = other.baseVersion
    const guarded = applyTombstonesToProjects(other.projects)
    applyLocalProjects(guarded, { baseVersion: other.baseVersion, bumpRev: true, writeDraft: false, status: 'saved' })
    savePausedRef.current = false
    setTabConflict(null)
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    setDraftPending(true)
    if (isCloudDirty()) queueCloudSave(guarded, other.baseVersion, { bumpRev: false })
    else setCloudStatus('saved')
    notify('已备份本标签页修改；已使用另一标签页的数据')
  }

  function resolveTabKeepBoth() {
    if (!tabConflict) return
    const userId = userRef.current.id
    if (!userId) return
    if (!backupProjectList(projectsRef.current, 'local', '本标签页')) return
    if (!backupProjectList(tabConflict.other.projects, 'cloud', '另一标签页')) return
    const base = cloudAckProjectsRef.current
    const merged = mergeKeepingBoth(base, projectsRef.current, tabConflict.other.projects, uid, '（其他标签页副本）')
    adoptDraftStamp(userId)
    applyLocalProjects(merged, { baseVersion: cloudBaseVersionRef.current, bumpRev: true, writeDraft: true, status: 'saved' })
    discardMergedEmergency(merged, projectsRef.current)
    savePausedRef.current = false
    setTabConflict(null)
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    setDraftPending(true)
    queueCloudSave(merged, cloudBaseVersionRef.current, { bumpRev: false })
    notify('已备份双方草稿；已保留两个标签页的修改')
  }

  function dismissTabConflict() {
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    notify('已暂停云端同步，可点击同步状态重新处理标签页冲突')
  }

  function clearLocalSource(source: LocalSource, userId: string) {
    if (source.kind === 'draft') {
      clearDraft(userId)
    } else if (source.kind === 'emergency') {
      try {
        getStorage()?.removeItem(`${CLOUD_EMERGENCY_PREFIX}${userId}:${tabIdRef.current}`)
      } catch {
        // ignore
      }
    }
  }

  async function resolveLocalSource(source: LocalSource) {
    const pending = pendingLoadRef.current
    if (!pending) return
    for (const item of pending.sources) {
      if (item === source) continue
      if (!backupProjectList(item.projects, 'local', `未选择的${item.label}`)) return
    }
    for (const item of pending.sources) {
      if (item !== source) clearLocalSource(item, pending.userId)
    }
    setLocalSourceConflict(null)
    setLocalSourceOpen(false)
    pendingLoadRef.current = null
    savePausedRef.current = false
    await continueCloudLoad(pending.userId, pending.epoch, source, pending.ack)
    notify(`已使用${source.label}，其他本地来源已备份`)
  }

  async function mergeLocalSources() {
    const pending = pendingLoadRef.current
    if (!pending) return
    if (pending.sources.length < 2) return
    let merged = pending.sources[0].projects
    for (const source of pending.sources.slice(1)) {
      merged = mergeKeepingBoth(pending.ack?.projects ?? null, merged, source.projects, uid, `（${source.label}副本）`)
    }
    const combined: LocalSource = { kind: 'draft', label: '合并后的本地数据', projects: merged }
    clearDraft(pending.userId)
    try {
      getStorage()?.removeItem(`${CLOUD_EMERGENCY_PREFIX}${pending.userId}:${tabIdRef.current}`)
    } catch {
      // ignore
    }
    setLocalSourceConflict(null)
    setLocalSourceOpen(false)
    pendingLoadRef.current = null
    savePausedRef.current = false
    await continueCloudLoad(pending.userId, pending.epoch, combined, pending.ack)
    notify('已合并全部本地来源并继续加载')
  }

  function dismissLocalSource() {
    setLocalSourceOpen(false)
    notify('本地存在多份数据，点击同步状态可选择保留哪一份')
  }

  if (supabase && !startupReady) {
    return <div className="boot-screen" aria-busy="true"/>
  }

  return <div data-primary-page={isPrimaryPage(page)} className={`app-shell ${secondaryPage ? 'mobile-secondary' : ''} ${page === 'assistant' ? 'ai-assistant-shell' : ''}`}>
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="brand"><div className="brand-mark"><Target size={19}/></div>{!collapsed && <div><b>PlanFlow</b><span>把计划变成进度</span></div>}</div>
      <div className="nav-label">工作空间</div>
      <nav className="main-nav">
        <NavButton icon={<LayoutDashboard size={18}/>} label="总览" active={page === 'home'} collapsed={collapsed} onClick={() => {setPage('home')}}/>
        <NavButton icon={<FolderKanban size={18}/>} label="项目" active={page === 'project-list' || page === 'projects'} collapsed={collapsed} onClick={() => {setPage('project-list')}} count={workProjects.length}/>
        <NavButton icon={<Layers size={18}/>} label="项目模板" active={page === 'templates'} collapsed={collapsed} onClick={() => {setPage('templates')}} count={templates.length}/>
        <NavButton icon={<CalendarDays size={18}/>} label="日历" active={page === 'calendar'} collapsed={collapsed} onClick={() => {setPage('calendar')}}/>
        <NavButton icon={<Plus size={18}/>} label="临时任务" active={page==='inbox'} collapsed={collapsed} onClick={()=>setPage('inbox')} count={inboxTasks.filter(t=>t.status!=='done').length}/>
        <NavButton icon={<Clock3 size={18}/>} label="每日计划" active={page === 'schedule'} collapsed={collapsed} onClick={() => {setPage('schedule')}}/>
        <NavButton icon={<CalendarDays size={18}/>} label="重要日" active={page==='important-days'} collapsed={collapsed} onClick={()=>setPage('important-days')}/>
        <NavButton icon={<CalendarCheck size={18}/>} label="常驻打卡" active={page === 'checkin'} collapsed={collapsed} onClick={() => {setPage('checkin')}} count={planMeta.checkinTasks.length}/>
        <NavButton icon={<Activity size={18}/>} label="复盘统计" active={page === 'stats'} collapsed={collapsed} onClick={() => {setPage('stats')}}/>
        <NavButton icon={<BookOpen size={18}/>} label="复盘历史" active={page === 'reviews'} collapsed={collapsed} onClick={() => {setPage('reviews')}} count={reviews.length}/>
        <NavButton icon={<AiManagementMark size={18}/>} label="AI 管理" active={page === 'ai'} collapsed={collapsed} onClick={() => {setPage('ai')}}/>
        {AI_ASSISTANT_UI_ENABLED && <NavButton icon={<AiAssistantMark size={18}/>} label="AI 助手" active={page === 'assistant'} collapsed={collapsed} onClick={() => {setPage('assistant')}}/>}
      </nav>
      <div className="sidebar-bottom">
        <button type="button" className="sidebar-toggle" onClick={()=>setCollapsed(!collapsed)} title={collapsed?'展开导航':'收起导航'} aria-label={collapsed?'展开导航':'收起导航'}>{collapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}{!collapsed&&<span>收起导航</span>}</button>
        <div className="account-card"><div className="sync-icon"><Cloud size={16}/></div><div><b>{userEmail || (supabase ? '未登录账号' : '本地体验模式')}</b><span>{supabase ? (userEmail ? '云端同步已开启' : '登录后开启多端同步') : '数据保存在当前浏览器'}</span></div></div>
        <NavButton icon={<Settings size={18}/>} label="设置与数据" active={page === 'settings' || page === 'data-management'} collapsed={collapsed} onClick={() => {setPage('settings')}}/>
        {userEmail ? <NavButton icon={<LogOut size={18}/>} label="退出登录" collapsed={collapsed} onClick={signOut}/> : supabase ? <NavButton icon={<LogIn size={18}/>} label="登录" collapsed={collapsed} onClick={() => setAuthOpen(true)}/> : null}
      </div>
    </aside>
    <TaskToggleContext.Provider value={toggleLiveTask}><main className="main-area">
      <header className="topbar">{secondaryPage ? <button type="button" className="icon-btn mobile-back-btn" onClick={goBack} aria-label="返回上一级"><ChevronLeft size={21}/></button> : <div className="mobile-topbar-brand" aria-hidden="true"><Target size={18}/></div>}<div className="breadcrumb">工作空间 <ChevronRight size={14}/> <b>{PAGE_TITLES[page]}</b></div><div className="top-actions"><button type="button" className="primary-btn small topbar-create" onClick={()=>setShowProjectModal(true)}><Plus size={15}/><span>新建项目</span></button><div className="global-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={typeof window !== 'undefined' && window.innerWidth <= 767 ? '搜索项目或任务' : '搜索项目、任务或标签'} aria-label="全局搜索"/>{search && <button type="button" className="search-clear" aria-label="清除搜索" onClick={()=>setSearch('')}><X size={13}/></button>}{search.trim() && <div className="search-results">{filteredProjects.slice(0,4).map(p=><button key={p.id} onClick={()=>{setActiveProjectId(p.id);setPage('projects');setSearch('')}}><FolderKanban size={14}/><span>{p.title}</span><small>项目</small></button>)}{searchStages.map(x=><button key={`${x.p.id}-${x.s.id}`} onClick={()=>openStageSearchResult(x.p,x.s)}><Layers size={14}/><span>{x.s.title}</span><small>{x.p.title} · 阶段</small></button>)}{searchTasks.map(x=><div className="live-task-pair" key={`${x.p.id}-${x.t.id}`}><TaskToggle task={x.t}/><button onClick={()=>{setActiveProjectId(x.p.id);setPage('projects');setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id});setSearch('')}}><span>{x.t.title}</span><small>{x.p.title}</small></button></div>)}{dayMatches.map(d=><button key={d.id} onClick={()=>{setSearch('');openDay({id:d.id,view:'detail'})}}><CalendarDays size={14}/><span>{d.title}</span><small>重要日</small></button>)}{!dayMatches.length && filteredProjects.length === 0 && searchStages.length === 0 && searchTasks.length === 0 && <p className="search-empty">没有匹配结果</p>}</div>}</div><button type="button" className={`icon-btn focus-btn ${activeTimer || activePomodoro ? 'active' : ''}`} onClick={()=>setFocusPanelOpen(true)} title="计时与专注" aria-label="打开计时与专注">{activeTimer||activePomodoro ? <span className="focus-mini-time">{activeTimer ? formatDuration(timerSeconds) : formatDuration(pomodoroRemaining)}</span> : <Timer size={18}/>}</button><button type="button" className={`sync-status ${syncBusy ? 'busy' : ''} ${syncClickable ? 'clickable' : ''} ${syncError ? 'error' : ''}`} onClick={syncClickable ? handleSyncRetry : undefined} title={syncClickable ? '点击重试同步' : syncLabelText}><span className="sync-dot"/><span className="sync-label">{syncLabelText}</span></button><button className="icon-btn bell-btn" title="提醒" aria-label="查看提醒" onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={18}/>{reminderCount>0&&<span className="bell-badge">{reminderCount>9?'9+':reminderCount}</span>}</button>{notificationsOpen && <div className="notification-panel"><div className="notification-head"><b>提醒</b><button className="text-btn" onClick={()=>setNotificationsOpen(false)}>关闭</button></div><p className="notification-summary">今天 {todayTasks.length} 项到期或逾期，另有 {upcoming.length} 项即将到期。</p>{dayAlerts.map(d=><button className="notification-item" key={d.id} onClick={()=>{setNotificationsOpen(false);openDay({id:d.id,view:'detail'})}}><BellRing size={14}/><span>{d.title} · {timing(d,today).reminder}</span></button>)}{pageReminders.map(item=><button className="notification-item" key={item.dedupeKey} onClick={()=>{setNotificationsOpen(false);if(item.target.page==='schedule')setScheduleDate(today);setPage(item.target.page)}}><BellRing size={14}/><span>{item.body}</span></button>)}{reminders.slice(0,8).map(x=><button className="notification-item" key={`${x.p.id}-${x.t.id}`} onClick={()=>{setNotificationsOpen(false);setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}}><BellRing size={14}/><span><b>{x.t.title}</b><small>{x.p.title} · {x.t.dueDate ? fmt(x.t.dueDate) : '无截止日期'}{x.t.dueDate && x.t.dueDate<today?' · 已逾期':''}</small></span></button>)}{reminderCount===0&&<p className="search-empty">暂无需要提醒的任务</p>}</div>}<div className="avatar" title={userEmail||'本地体验模式'}>{userEmail ? userEmail[0].toUpperCase() : 'P'}</div></div></header>
      <div className="content-wrap">
        {backupReminder && <section className="panel backup-reminder"><div><b>{backupReminder.days === null ? '还没有导出过备份' : `距上次备份已 ${backupReminder.days} 天`}</b><small>建议导出 JSON 备份，避免浏览器数据被清理后丢失。</small></div><div className="backup-reminder-actions"><button type="button" className="primary-btn small" onClick={exportData}>导出备份</button><button type="button" className="text-btn" onClick={()=>{dismissBackupReminder(today);setBackupReminder(null)}}>稍后提醒</button></div></section>}
        {page==='important-days'&&<DayPage days={days} today={today} open={openDay}/>}
        {page === 'home' && <HomePage traffic={cloudUserId && <TrafficCard key={cloudUserId} token={trafficToken}/>} dayStrip={<>{advice && <PriorityNotice key={advice.key} notice={advice} today={today} user={cloudUserId} plan={cloudUserId&&AI_ASSISTANT_UI_ENABLED&&AI_WRITE_UI_ENABLED?()=>{setPlanningPrompt('重新安排未来七天计划 ');setPage('assistant')}:undefined}/>}<DayStrip days={days} today={today} open={openDay} more={()=>setPage('important-days')}/></>} today={today} liveProjects={liveProjects} sortedLiveProjects={sortedLiveProjects} totals={totals} todayTasks={todayTasks} upcoming={upcoming} onNewProject={()=>setShowProjectModal(true)} onOpenProject={id=>{setActiveProjectId(id);setPage('projects')}} onSeeAll={()=>setPage('project-list')} onOpenTask={ref=>{setActiveProjectId(ref.p.id);setSelectedTask({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id})}} onDoneTask={ref=>patchTask(ref.p.id,ref.s.id,ref.t.id,t=>applyTaskStatus(t,'done'))} onDuplicate={duplicateDemo} onPin={togglePinned} onEditProject={setEditingProject} onDeleteProject={deleteProject} onArchiveProject={project=>archiveProject(project)} onOpenDailyPlan={()=>{setScheduleDate(today);setPage('schedule')}}/>}
        {page === 'project-list' && <ProjectListPage projects={workProjects} onNewProject={()=>setShowProjectModal(true)} onOpenProject={id=>{setActiveProjectId(id);setPage('projects')}} onEditProject={setEditingProject} onDuplicate={duplicateDemo} onPin={togglePinned} onDeleteProject={deleteProject} onArchiveProject={project=>archiveProject(project)}/>}
        {page === 'projects' && <ProjectPage dayLinks={linkedDays.length>0&&<div>{dayLink(linkedDays[0],timing(linkedDays[0],today).label)}{linkedDays.length>1&&<details><summary>另有 {linkedDays.length-1} 个重要日</summary>{linkedDays.slice(1).map(d=>dayLink(d,timing(d,today).label))}</details>}</div>} activeProject={activeProject} workProjects={workProjects} displayStages={displayStages} filteredActiveTasks={filteredActiveTasks} projectView={projectView} taskFilter={taskFilter} expandedStages={expandedStages} today={today} onNewProject={()=>setShowProjectModal(true)} onBack={()=>setPage('project-list')} onEditProject={setEditingProject} onAddStage={()=>{if(activeProject)setShowStageModal({projectId:activeProject.id})}} onPin={togglePinned} onStatusChange={status=>{if(!activeProject)return;if(status==='archived')archiveProject(activeProject,true);else setProjectStatus(activeProject.id,status)}} onSaveTemplate={saveAsTemplate} onDuplicate={duplicateDemo} onDeleteProject={deleteProject} onArchiveProject={project=>archiveProject(project)} onViewChange={setProjectView} onFilterChange={setTaskFilter} onToggleStage={toggleStage} onEditStage={stage=>{if(activeProject)setShowStageModal({projectId:activeProject.id,stage})}} onDeleteStage={stageId=>{if(activeProject)removeStage(activeProject.id,stageId)}} onMoveStage={(stageId,direction)=>{if(activeProject)reorderStage(activeProject.id,stageId,direction)}} onReorderStage={(draggedId,targetId,after)=>{if(activeProject)reorderStageTo(activeProject.id,draggedId,targetId,after)}} onReorderTask={(stageId,draggedId,targetId,after)=>{if(activeProject)reorderTaskTo(activeProject.id,stageId,draggedId,targetId,after)}} onMoveTask={(stageId,taskId,direction)=>{if(activeProject)moveTask(activeProject.id,stageId,taskId,direction)}} onToggleStageDone={stage=>{const original=activeProject?.stages.find(item=>item.id===stage.id);if(original&&activeProject)toggleStageDone(activeProject.id,original)}} onAddTask={stageId=>{if(activeProject)setShowTaskModal({projectId:activeProject.id,stageId})}} onOpenTask={(stageId,taskId)=>{if(activeProject)setSelectedTask({projectId:activeProject.id,stageId,taskId})}} onEditTask={(stage,task)=>{if(activeProject)setShowTaskModal({projectId:activeProject.id,stageId:stage.id,task})}} onDeleteTask={(stage,task)=>{if(activeProject)deleteTask(activeProject.id,stage.id,task.id)}} onTaskStatus={(stage,task,status)=>{if(activeProject)patchTask(activeProject.id,stage.id,task.id,x=>applyTaskStatus(x,status))}} onToggleTaskStatus={(_,task)=>toggleLiveTask(task)} onSelectProject={setActiveProjectId}/>}
        {page === 'calendar' && <CalendarPage hiddenDayCount={activeDays.filter(d=>!d.showOnCalendar).length} renderDays={calendarDays} projects={liveProjects} today={today} view={calendarView} cursor={calendarCursor} selected={calendarSelected} onViewChange={setCalendarView} onCursorChange={setCalendarCursor} onSelectedChange={setCalendarSelected} onReschedule={(p,s,t,date)=>rescheduleTaskDueDate({p,s,t},date)} onOpen={(p,s,t)=>{setActiveProjectId(p.id);setSelectedTask({projectId:p.id,stageId:s.id,taskId:t.id})}}/>}
        {page==='inbox' && <InboxPage projects={workProjects} assistant={AI_ASSISTANT_UI_ENABLED&&AI_WRITE_UI_ENABLED?()=>setPage('assistant'):undefined} move={(id,p,s)=>{
          const result=transferInboxTask(projectsRef.current,id,p,s)
          if(!result.projects)return result.error
          updateProjects(()=>result.projects)
          notify('已转入项目')
        }} tasks={inboxTasks} today={today} add={()=>setCaptureOpen(true)} open={openInboxTask} plan={()=>{setScheduleDate(today);setPage('schedule')}}/>}
        {page === 'schedule' && <SchedulePage undo={lastInsert?undoInsert:undefined} projects={liveProjects} today={today} date={scheduleDate} onDateChange={setScheduleDate} onSchedule={scheduleTask} onOpenTask={ref=>{setActiveProjectId(ref.p.id);setSelectedTask({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id})}} checkinTasks={planMeta.checkinTasks} checkinRecords={planMeta.checkinRecords} onCheckIn={checkIn}/>}
        {page === 'checkin' && <CheckinPage tasks={planMeta.checkinTasks} records={planMeta.checkinRecords} today={today} onSave={saveCheckinTask} onDeleteTask={deleteCheckinTask} onCheckIn={checkIn} onDeleteRecord={deleteCheckinRecord}/>}
        {page === 'more' && <MobileMorePage showWidgets={isAndroidApp} userEmail={userEmail} onNavigate={setPage} onLogin={()=>setAuthOpen(true)} onLogout={signOut} aiAssistantEnabled={AI_ASSISTANT_UI_ENABLED}/>}
        {page === 'templates' && (templateEditorProject ? <TemplateEditorPage template={templateEditorProject} draftMode={Boolean(templateDraft)} expandedStages={expandedStages} onBack={discardTemplateDraft} onSaveDraft={saveTemplateDraft} onEditInfo={()=>setEditingProject(templateEditorProject)} onApply={()=>instantiateTemplate(templateEditorProject)} onAddStage={()=>setShowStageModal({projectId:templateEditorProject.id})} onToggleStage={toggleStage} onEditStage={stage=>setShowStageModal({projectId:templateEditorProject.id,stage})} onDeleteStage={stageId=>removeStage(templateEditorProject.id,stageId)} onMoveStage={(stageId,direction)=>reorderStage(templateEditorProject.id,stageId,direction)} onReorderStage={(draggedId,targetId,after)=>reorderStageTo(templateEditorProject.id,draggedId,targetId,after)} onReorderTask={(stageId,draggedId,targetId,after)=>reorderTaskTo(templateEditorProject.id,stageId,draggedId,targetId,after)} onMoveTask={(stageId,taskId,direction)=>moveTask(templateEditorProject.id,stageId,taskId,direction)} onToggleStageDone={stage=>toggleStageDone(templateEditorProject.id,stage)} onAddTask={stageId=>setShowTaskModal({projectId:templateEditorProject.id,stageId})} onOpenTask={(stageId,taskId)=>{const stage=templateEditorProject.stages.find(item=>item.id===stageId);const task=stage?.tasks.find(item=>item.id===taskId);if(stage&&task)setShowTaskModal({projectId:templateEditorProject.id,stageId,task})}} onEditTask={(stage,task)=>setShowTaskModal({projectId:templateEditorProject.id,stageId:stage.id,task})} onDeleteTask={(stage,task)=>deleteTask(templateEditorProject.id,stage.id,task.id)} onTaskStatus={(stage,task,status)=>patchTask(templateEditorProject.id,stage.id,task.id,x=>applyTaskStatus(x,status))} onToggleTaskStatus={(stage,task)=>patchTask(templateEditorProject.id,stage.id,task.id,x=>applyTaskStatus(x,x.status==='done'?'doing':'done'))}/> : <TemplatesPage templates={templates} builtIns={builtInTemplates} onNewTemplate={createBlankTemplate} onApply={instantiateTemplate} onEditTemplate={template=>setEditingTemplateId(template.id)} onEditCopy={startTemplateDraft} onDelete={removeTemplate} onBack={()=>setPage('projects')}/>)}
        {page === 'stats' && <StatsPage projects={liveProjects} trendProjects={taskProjects} timeEntries={planMeta.timeEntries} focusSessions={planMeta.focusSessions} overdueMarks={planMeta.overdueMarks ?? []} totals={totals} today={today} reviewForm={reviewForm} setReviewForm={setReviewForm} onSaveReview={saveReview} onAutoSummary={autoSummarizeReview} onOpenHistory={()=>setPage('reviews')}/>}
        {page === 'reviews' && <ReviewHistoryPage reviews={reviews} projects={workProjects} onBack={()=>setPage('stats')} onUpdateReview={updateReview} onDeleteReview={deleteReview}/>}
        {page === 'ai' && <AiManagementPage key={`ai-management-${cloudUserId || 'guest'}`} userId={cloudUserId} userEmail={userEmail} cloudSession={cloudSession} onLogin={()=>setAuthOpen(true)} onNotify={notify} getAccessToken={getCloudAccessToken}/>}
        {page === 'assistant' && (AI_ASSISTANT_UI_ENABLED
          ? <AiAssistantPage initialPrompt={planningPrompt} onWorkCommand={handleWorkCommand} key={`ai-assistant-${cloudUserId || 'guest'}`} projects={projects} today={today} userId={cloudUserId} cloudSession={cloudSession} writeEnabled={AI_WRITE_UI_ENABLED} onLogin={()=>setAuthOpen(true)} onNotify={notify} onOpenAiSettings={()=>setPage('ai')} getAccessToken={getCloudAccessToken} onBack={goBack} onApplyWrite={applyAiOperation} onApplyAction={applyAiAction} onApplyDay={applyAiDay} activeProjectId={activeProjectId}/>
          : <section className="panel"><h3>AI 助手未启用</h3><p className="muted-paragraph">当前构建未开启 AI 助手入口。</p></section>)}
        {isAndroidApp && page === 'widgets' && widgetSettings}
        {page === 'settings' && <SettingsPage userEmail={userEmail} projects={projects} cloudInfo={{ session: cloudSession, version: cloudSession && cloudLoadStatus === 'ready' ? cloudBaseVersionRef.current : null, updatedAt: cloudSession && cloudLoadStatus === 'ready' ? cloudAckUpdatedAtRef.current : null, pending: cloudSession ? draftUnsynced : false, statusLabel: syncLabelText, unavailableReason: !supabase ? '未配置 Supabase，当前为本地模式' : !userEmail ? '未登录云端账号' : undefined }} webPush={<>{isAndroidApp ? androidSettings : <WebPushSettings projects={projects} today={today} minute={localMinute} userId={cloudUserId} userEmail={userEmail} cloudSession={cloudSession} onLogin={()=>setAuthOpen(true)} onNotify={notify} getAccessToken={getCloudAccessToken}/>}<ReminderPreferences value={planMeta.reminderSettings} save={reminderSettings=>updateProjects(prev=>updatePlanMeta(prev,meta=>({...meta,reminderSettings})))}/></>} onOpenDataManagement={()=>setPage('data-management')} onLogin={()=>setAuthOpen(true)} onExport={exportData} onImport={importData} onReset={resetDemo}/>}
        {page === 'data-management' && <DataManagementPage projects={projects} planMeta={planMeta} protectedKeys={protectedStorageKeys} userEmail={userEmail} cloudSession={cloudSession} offline={offline} syncLabel={syncLabelText} pending={cloudSession ? draftUnsynced : false} onBack={()=>setPage('settings')} onRestoreProject={project=>archiveProject(project,false)} onPermanentDeleteProject={permanentlyDeleteArchivedProject} onCleanup={cleanupHistory} onExportJson={(value,filename)=>downloadJson(value,filename)} onExportStorageKey={exportStorageKey} onDeleteStorageKey={deleteStorageKey} onRestoreStorageKey={restoreStorageKey}/>}
      </div>
      <footer className="footer"><span>PlanFlow · 把计划变成进度</span><span>{supabase ? (userEmail ? '云端数据空间' : '尚未登录') : '本地体验版'} · v1.0</span></footer>
    </main></TaskToggleContext.Provider>

    <FloatingCapture open={()=>setCaptureOpen(true)}/>
    {captureOpen && <CaptureModal projects={liveProjects} close={()=>setCaptureOpen(false)} save={(task,changes)=>{
      updateProjects(list=>captureTask(changes?applyShifts(list,changes):list,{
        ...task,capturedOn:today,...(changes?{interruptedOn:today,shiftedTasks:changes.length}:{})
      }))
      if(changes){
        setLastInsert({key:agendaKey(projectsRef.current),changes,id:task.id})
        pauseTimer()
        pausePomodoro()
      }
      setCaptureOpen(false)
      if(task.status==='doing') openInboxTask(task)
      else notify(task.dueDate?'已加入今天的临时任务':'已加入临时任务收集箱')
    }}/>}
    {dayPanel&&<DayDialog canManage={page==='important-days'} key={dayPanel.id+dayPanel.view} panel={dayPanel} days={days} today={today} open={openDay} save={saveDay} projects={workProjects} newId={uid}/>}
    {selected && <TaskDrawer project={selected.project} stage={selected.stage} task={selected.task} onClose={()=>setSelectedTask(null)} onToggleSubtask={(id,done)=>toggleSubtask(selected.project.id,selected.stage.id,selected.task.id,id,done)} onStatus={status=>patchTask(selected.project.id,selected.stage.id,selected.task.id,t=>applyTaskStatus(t,status))} onAddNote={addNote} onAddSubtask={addSubtask} onDeleteSubtask={deleteSubtask} onEditSubtask={editSubtask} onMoveSubtask={moveSubtask} onDeleteNote={deleteNote} onEditNote={editNote} onEdit={()=>{setShowTaskModal({projectId:selected.project.id,stageId:selected.stage.id,task:selected.task});setSelectedTask(null)}} onDelete={()=>deleteTask(selected.project.id,selected.stage.id,selected.task.id)} activeTimer={activeTimer} timerSeconds={activeTimer?.taskId===selected.task.id?timerSeconds:0} timeEntries={planMeta.timeEntries} focusSessions={planMeta.focusSessions} onTimerStart={()=>startTimer(selected)} onTimerPause={pauseTimer} onTimerResume={resumeTimer} onTimerFinish={finishTimer} onFocusStart={()=>startPomodoro(selected.task)} onDeleteTimeEntry={deleteTimeEntry} onDeleteFocusSession={deleteFocusSession} checkinTask={selectedCheckin} checkinTodayCount={selectedCheckinTodayCount} checkinActive={selectedCheckin?isCheckinActive(selectedCheckin,today):false} onCheckIn={checkIn}/>}
    {showProjectModal && <ProjectModal templateOptions={templateProjectOptions} categories={projectCategories} onClose={()=>setShowProjectModal(false)} onSubmit={createProject}/>}
    {editingProject && <ProjectModal project={editingProject} categories={projectCategories} onClose={()=>setEditingProject(null)} onSubmit={saveProject}/>}
    {showTaskModal && (()=>{const p=templateDraft?.draft.id===showTaskModal.projectId?templateDraft.draft:projects.find(item=>item.id===showTaskModal.projectId);const stage=p?.stages.find(item=>item.id===showTaskModal.stageId);return <TaskModal task={showTaskModal.task} tagOptions={tagOptions} manualActualHours={showTaskModal.task ? manualActualHours(showTaskModal.task, planMeta.timeEntries) : 0} dateBounds={p&&stage?{projectStart:p.startDate,projectEnd:p.endDate,stageStart:stage.startDate,stageEnd:stage.endDate}:undefined} checkinTasks={planMeta.checkinTasks} checkinLinks={checkinTaskLinks} allowCheckin={Boolean(p&&!p.isTemplate&&!p.isSystem)} onClose={()=>setShowTaskModal(null)} onSubmit={saveTask}/>})()}
    {isAndroidApp && <AndroidActions drawer={!!selectedTask} owner={androidOwner} ready={androidReady} projects={projects} timer={activePomodoro}
      blocked={Boolean(conflict || tabConflict || localTabConflict || localSourceConflict || cloudRepairPending)}
      permission={setNotificationPermission} notify={notify}
      control={command=>{
        if(command==='start' && !getPlanMeta(projectsRef.current).activePomodoro)startPomodoro()
        if(command==='pause')pausePomodoro()
        if(command==='resume')resumePomodoro()
        if(command==='end')endPomodoro('early')
        if(command==='open')setFocusPanelOpen(true)
      }}
      act={(item,action)=>{
        if('projectId' in item){
          const ref=findTaskRef(projectsRef.current,item.taskId)
          if(!ref || ref.project.id!==item.projectId || ref.stage.id!==item.stageId || ref.task.status==='done')return
          if(action==='focus' && item.kind==='slot-start')startPomodoro(ref.task)
          else if(ref.project.id===inboxId)openInboxTask(ref.task)
          else openPushTarget(item.target)
        }else if(action==='check' && item.kind==='checkin'){
          const meta=getPlanMeta(projectsRef.current)
          const task=meta.checkinTasks.find(t=>t.id===item.taskId)
          if(task && !meta.checkinRecords.some(r=>r.taskId===task.id && r.date===localDateString()))checkIn(task)
        }else {if(item.kind==='daily-plan')setScheduleDate(localDateString());navigate(item.target.page)}
      }}/>}
    {focusPanelOpen && <FocusCenter work={{initial:workText,entries:planMeta.timeEntries,options:workOptions(),save:saveWork,start:id=>{const ref=findTaskRef(projects,id);if(ref)startTimer(ref)}}} activeTimer={activeTimer} timerTask={activeTimerRef} timerSeconds={timerSeconds} activePomodoro={activePomodoro} pomodoroRemaining={pomodoroRemaining} settings={planMeta.pomodoroSettings} timeEntries={planMeta.timeEntries} focusSessions={planMeta.focusSessions} projects={liveProjects} taskLabel={id=>findTaskRef(projects,id)?.task.title||'任务已删除'} onStartTimer={id=>{const ref=findTaskRef(projects,id);if(ref)startTimer(ref)}} onPauseTimer={pauseTimer} onResumeTimer={resumeTimer} onFinishTimer={finishTimer} onStartPomodoro={taskId=>{const ref=taskId?findTaskRef(projects,taskId):null;startPomodoro(ref?.task)}} onPausePomodoro={pausePomodoro} onResumePomodoro={resumePomodoro} onFinishEarly={()=>endPomodoro('early')} onSkipPomodoro={()=>endPomodoro('skip')} onResetPomodoro={resetPomodoro} notificationPermission={notificationPermission} onRequestNotifications={()=>void requestPomodoroNotifications()} onSaveSettings={updatePomodoroSettings} onDeleteTimeEntry={deleteTimeEntry} onDeleteFocusSession={deleteFocusSession} onOpenTask={id=>{const ref=findTaskRef(projects,id);if(ref){setActiveProjectId(ref.project.id);setSelectedTask({projectId:ref.project.id,stageId:ref.stage.id,taskId:id});setFocusPanelOpen(false)}}} onClose={()=>{setWorkText('');setFocusPanelOpen(false)}}/>}
    {showStageModal && (()=>{const p=templateDraft?.draft.id===showStageModal.projectId?templateDraft.draft:projects.find(item=>item.id===showStageModal.projectId);return <StageModal stage={showStageModal.stage} bounds={p?{projectStart:p.startDate,projectEnd:p.endDate}:undefined} onClose={()=>setShowStageModal(null)} onSubmit={saveStage}/>})()}
    {confirmDialog && <ConfirmDialog title={confirmDialog.title} message={confirmDialog.message} confirmLabel={confirmDialog.confirmLabel} danger={confirmDialog.danger} onClose={()=>setConfirmDialog(null)} onConfirm={()=>{const action=confirmDialog.onConfirm;setConfirmDialog(null);void action()}}/>}
    {authOpen && <Modal title="登录 PlanFlow" onClose={()=>setAuthOpen(false)}><form className="form-stack" onSubmit={signIn}><p className="form-hint">使用管理员分配的 Supabase 账号登录，在不同设备间同步你的项目。</p><label>邮箱<input type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} required placeholder="name@example.com"/></label><label>密码<input type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)} required minLength={6} placeholder="至少 6 位"/></label><div className="modal-actions"><button className="primary-btn" type="submit"><LogIn size={15}/> 登录</button></div></form></Modal>}
    {localTabConflict && <Modal title="另一标签页修改了数据" onClose={resolveLocalTabKeepLocal}><div className="form-stack"><p className="form-hint">检测到另一个标签页写入了不同的本地数据。本标签页已暂停自动保存；关闭窗口将保留本标签页数据。</p><div className="criteria-box">本标签页：{projectStats(projects).projects} 个项目 · {projectStats(projects).stages} 个阶段 · {projectStats(projects).tasks} 个任务<br/>另一标签页：{projectStats(localTabConflict.incoming).projects} 个项目 · {projectStats(localTabConflict.incoming).stages} 个阶段 · {projectStats(localTabConflict.incoming).tasks} 个任务</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={resolveLocalTabUseIncoming}>使用另一标签页</button><button type="button" className="secondary-btn" onClick={resolveLocalTabKeepBoth}>保留双方</button><button type="button" className="primary-btn" onClick={resolveLocalTabKeepLocal}>保留本标签页</button></div></div></Modal>}
    {conflict && conflictOpen && <Modal title="检测到同步冲突" onClose={dismissConflict}><div className="form-stack"><p className="form-hint">{conflict.reason === 'load' ? '云端已有数据，本地也存在未同步的数据。' : conflict.reason === 'save' ? '保存时发现云端已被其他设备更新。' : '收到云端更新，与本地修改重叠。'}请选择保留方式；继续前会自动备份将被放弃的数据。</p><div className="criteria-box">{conflict.remoteLabel}：{projectStats(conflict.remote).projects} 个项目 · {projectStats(conflict.remote).stages} 个阶段 · {projectStats(conflict.remote).tasks} 个任务{conflict.remoteVersion !== null && <> · 版本 {conflict.remoteVersion}</>}<br/>本地：{projectStats(conflict.local).projects} 个项目 · {projectStats(conflict.local).stages} 个阶段 · {projectStats(conflict.local).tasks} 个任务</div>{conflict.conflicts.length > 0 && <div className="conflict-warning">重叠项目：{conflict.conflicts.map(c => conflict.local.find(p => p.id === c.id)?.title || conflict.remote.find(p => p.id === c.id)?.title || c.id).join('、')}。选择「保留双方」会为重叠项目生成副本。</div>}{conflictConfirm ? <><div className="conflict-warning">使用云端数据将丢弃本地未保存的修改（含未同步内容），且无法从本地恢复。确定继续吗？</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(false)}>取消</button><button type="button" className="danger-btn" onClick={resolveUseCloud}>确认使用云端数据（丢弃本地修改）</button></div></> : <div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissConflict}>稍后处理</button><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(true)}>使用云端数据</button><button type="button" className="secondary-btn" onClick={resolveKeepBoth}>保留双方</button><button type="button" className="primary-btn" onClick={resolveKeepLocal}>保留本地修改</button></div>}</div></Modal>}
    {tabConflict && tabConflictOpen && <Modal title="另一标签页也在修改" onClose={dismissTabConflict}><div className="form-stack"><p className="form-hint">检测到另一个标签页写入了不同的草稿，本标签页已暂停自动同步。继续前会自动备份将被放弃的数据。</p><div className="criteria-box">本标签页：{projectStats(tabConflict.localProjects).projects} 个项目 · {projectStats(tabConflict.localProjects).tasks} 个任务<br/>另一标签页：{projectStats(tabConflict.other.projects).projects} 个项目 · {projectStats(tabConflict.other.projects).tasks} 个任务</div>{tabConflictConfirm ? <><div className="conflict-warning">使用另一标签页的数据会丢弃本标签页当前修改。确定继续吗？</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setTabConflictConfirm(false)}>取消</button><button type="button" className="danger-btn" onClick={resolveTabUseOther}>确认使用另一标签页数据</button></div></> : <div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissTabConflict}>稍后处理</button><button type="button" className="secondary-btn" onClick={()=>setTabConflictConfirm(true)}>使用另一标签页</button><button type="button" className="secondary-btn" onClick={resolveTabKeepBoth}>保留双方</button><button type="button" className="primary-btn" onClick={resolveTabKeepLocal}>保留本标签页</button></div>}</div></Modal>}
    {localSourceConflict && localSourceOpen && <Modal title="发现多份未同步数据" onClose={dismissLocalSource}><div className="form-stack"><p className="form-hint">本机存在多份来源不同的数据。请选择要继续使用的一份，其他来源会先备份；也可以合并全部。</p>{localSourceConflict.sources.map((source, index) => <div className="criteria-box" key={`${source.kind}-${index}`}><b>{source.label}</b><br/>{projectStats(source.projects).projects} 个项目 · {projectStats(source.projects).stages} 个阶段 · {projectStats(source.projects).tasks} 个任务<div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>void resolveLocalSource(source)}>使用此数据</button></div></div>)}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissLocalSource}>稍后处理</button>{localSourceConflict.sources.length > 1 && <button type="button" className="primary-btn" onClick={()=>void mergeLocalSources()}>合并全部并继续</button>}</div></div></Modal>}
    {pendingImport && <Modal title="确认导入数据" onClose={cancelImport}><div className="form-stack"><p className="form-hint">导入将覆盖当前全部项目和任务。确认前会自动备份当前数据；任一备份失败都会取消导入。</p><div className="criteria-box">将导入：{pendingImport.stats.projects} 个项目 · {pendingImport.stats.stages} 个阶段 · {pendingImport.stats.tasks} 个任务</div>{pendingImport.report.changed && <div className="conflict-warning">数据校验：补全 {pendingImport.report.repaired} 处，忽略 {pendingImport.report.dropped} 条无效条目。原始文件建议保留。</div>}{pendingImport.dateIssues && pendingImport.dateIssues.length > 0 && <div className="conflict-warning">检测到 {pendingImport.dateIssues.length} 处日期范围异常；导入会保留原值，请在项目中修正：{pendingImport.dateIssues.slice(0, 4).join('；')}{pendingImport.dateIssues.length > 4 ? '…' : ''}</div>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={cancelImport}>取消</button><button type="button" className="primary-btn" onClick={confirmImport}><Check size={15}/> 确认导入</button></div></div></Modal>}
    {swUpdateReady && <div className="update-banner" role="status"><span>新版</span><button type="button" className="primary-btn small" onClick={()=>void applyServiceWorkerUpdate()}>立即更新</button><button type="button" className="text-btn" onClick={()=>setSwUpdateReady(false)}>稍后</button></div>}
    {toast && <div className="toast"><CheckCircle2 size={17}/>{toast}{undoTask.current&&<button type="button" onClick={()=>undoTask.current?.()}>撤销</button>}</div>}
    {!secondaryPage && <nav className="mobile-bottom-nav" aria-label="手机端主导航"><button data-page="home" aria-current={page==='home'?'page':undefined} className={page==='home'?'active':''} onClick={()=>setPage('home')}><LayoutDashboard size={18}/><span>首页</span></button><button data-page="projects" aria-current={page==='project-list'||page==='projects'?'page':undefined} className={page==='project-list'||page==='projects'?'active':''} onClick={()=>setPage('project-list')}><FolderKanban size={18}/><span>项目</span></button><button data-page="calendar" aria-current={page==='calendar'?'page':undefined} className={page==='calendar'?'active':''} onClick={()=>setPage('calendar')}><CalendarDays size={18}/><span>日历</span></button><button data-page="checkin" aria-current={page==='checkin'?'page':undefined} className={page==='checkin'?'active':''} onClick={()=>setPage('checkin')}><CalendarCheck size={18}/><span>打卡</span></button><button data-page="more" aria-current={page==='more'?'page':undefined} className={page==='more'?'active':''} onClick={()=>setPage('more')}><UserRound size={18}/><span>我的</span></button></nav>}
  </div>
}

export default App
