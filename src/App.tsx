import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, Archive, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, Circle, CircleHelp, Clock3, Cloud, Copy, Download,
  FolderKanban, LayoutDashboard, ListTodo, LogIn, LogOut, Menu, MoreHorizontal,
  Pencil, Plus, RefreshCw, Settings, Sparkles, Target, Trash2, X, Zap,
  BookOpen, Link as LinkIcon, Play, Pause, Flag, PanelLeftClose, PanelLeftOpen,
  Search, Pin, PinOff, Tag, ChevronUp, ChevronDown as ChevronDownIcon,
  Bookmark, Clock, Layers, BellRing
} from 'lucide-react'
import type { Priority, Project, ProjectStatus, Review, Stage, Status, Task } from './types'
import { cloneDemo, demoProjects } from './data'
import { formatMonthDay, localDateString } from './date'
import { normalizeProjects, type NormalizeReport } from './normalize'
import { applyTaskStatus } from './taskStatus'
import {
  CONFLICT_BACKUP_PREFIX, CORRUPT_BACKUP_PREFIX, PREIMPORT_BACKUP_PREFIX,
  downloadJson, downloadText, getStorage, readRawProjects, saveProjects, saveRawBackup
} from './storage'
import { stableStringify, valuesEqual } from './stableJson'
import { duplicateProject, mergeProjectDocuments, mergeKeepingBoth, type MergeConflict } from './merge'
import { decideRemoteUpdate } from './syncDecision'
import {
  CLOUD_ACK_PREFIX, CLOUD_DRAFT_PREFIX,
  clearDraft, getTabId, readAck, readDraft, readEmergencyDraft,
  writeAck, writeDraft, writeEmergencyDraft,
  type CloudAck, type CloudDraft,
} from './cloudDraft'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined
const supabase: SupabaseClient | null = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null
const uid = () => Math.random().toString(36).slice(2, 10)
const fmt = formatMonthDay
const allTasks = (p: Project) => p.stages.flatMap(s => s.tasks)
const doneCount = (p: Project) => allTasks(p).filter(t => t.status === 'done').length
const progress = (p: Project) => allTasks(p).length ? Math.round(doneCount(p) / allTasks(p).length * 100) : 0
const stageProgress = (s: Stage) => s.tasks.length ? Math.round(s.tasks.filter(t => t.status === 'done').length / s.tasks.length * 100) : 0
const statusLabel: Record<Status, string> = { todo: '待开始', doing: '进行中', done: '已完成', paused: '已暂停' }
const priorityLabel: Record<Priority, string> = { high: '高优先级', medium: '中优先级', low: '低优先级' }
const emptyTask = (): Task => ({ id: uid(), title: '', description: '', status: 'todo', priority: 'medium', startDate: localDateString(), dueDate: '', estimatedHours: 2, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [] })
const MAX_CLOUD_RETRIES = 3
const CLOUD_RETRY_DELAYS = [3000, 10000, 30000]
const REVIEWS_KEY = 'planflow-v1-reviews'
const projectStatusLabel: Record<ProjectStatus, string> = { todo: '未开始', active: '进行中', paused: '已暂停', done: '已完成', archived: '已归档' }

function sanitizeReviews(value: unknown): Review[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Review => Boolean(item) && typeof item === 'object'
    && typeof (item as Review).id === 'string' && typeof (item as Review).weekStart === 'string')
}

function reviewsKey(userId: string | null): string {
  return userId ? `${REVIEWS_KEY}:${userId}` : REVIEWS_KEY
}

function loadStoredReviews(userId: string | null): Review[] {
  try {
    const raw = getStorage()?.getItem(reviewsKey(userId))
    return raw ? sanitizeReviews(JSON.parse(raw) as unknown) : []
  } catch {
    return []
  }
}

function weekStartOf(date: string): string {
  const value = new Date(`${date}T00:00:00`)
  const day = (value.getDay() + 6) % 7
  value.setDate(value.getDate() - day)
  return localDateString(value)
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
type CloudLoadStatus = 'idle' | 'loading' | 'ready' | 'error' | 'conflict'

interface InitialLoad {
  projects: Project[]
  raw: string | null
  report: NormalizeReport | null
  parseError: boolean
}

interface PendingImport {
  projects: Project[]
  report: NormalizeReport
  stats: { projects: number; stages: number; tasks: number }
  reviews?: Review[]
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

interface PendingLoad {
  userId: string
  epoch: number
  allowLocalConflict: boolean
  ack: CloudAck | null
  sources: LocalSource[]
}

function loadInitialProjects(): InitialLoad {
  const raw = readRawProjects()
  if (!raw) return { projects: cloneDemo(), raw: null, report: null, parseError: false }
  try {
    const parsed = JSON.parse(raw) as unknown
    const { projects, report } = normalizeProjects(parsed)
    const isArray = Array.isArray(parsed)
    const rawCount = isArray ? parsed.length : 0
    if (!isArray || (rawCount > 0 && projects.length === 0)) {
      return { projects: cloneDemo(), raw, report, parseError: true }
    }
    return { projects, raw, report, parseError: false }
  } catch {
    return { projects: cloneDemo(), raw, report: null, parseError: true }
  }
}

function projectStats(list: Project[]) {
  return {
    projects: list.length,
    stages: list.reduce((count, project) => count + project.stages.length, 0),
    tasks: list.reduce((count, project) => count + project.stages.reduce((sum, stage) => sum + stage.tasks.length, 0), 0),
  }
}

function isMeaningfulProjects(list: Project[]): boolean {
  if (list.length === 0) return false
  if (list.some(project => !project.isDemo)) return true
  return stableStringify(list) !== stableStringify(cloneDemo())
}


const presetTemplates: { key: string; title: string; description: string; stages: { title: string; tasks: string[] }[] }[] = [
  { key: 'exam', title: '考研备考模板', description: '从择校到冲刺的完整备考结构', stages: [
    { title: '择校与资料准备', tasks: ['确定目标院校和专业', '收集考试大纲和真题', '制定复习时间表'] },
    { title: '基础复习', tasks: ['完成第一轮知识点学习', '整理错题和笔记'] },
    { title: '强化刷题', tasks: ['分题型专项训练', '每周完成一套真题'] },
    { title: '冲刺模拟', tasks: ['全真模拟考试', '复盘薄弱环节', '调整作息和心态'] },
  ] },
  { key: 'travel', title: '旅行准备模板', description: '把一次旅行拆成可执行的准备清单', stages: [
    { title: '目的地与预算', tasks: ['确定目的地和日期', '制定预算'] },
    { title: '行程规划', tasks: ['列出必去地点', '安排每日路线'] },
    { title: '预订与证件', tasks: ['预订交通和住宿', '检查证件和保险'] },
    { title: '出行准备', tasks: ['整理行李清单', '下载离线地图', '告知家人行程'] },
  ] },
  { key: 'course', title: '课程项目模板', description: '适合课程作业和小组项目', stages: [
    { title: '选题与调研', tasks: ['确定选题', '收集资料和参考文献'] },
    { title: '方案设计', tasks: ['完成方案初稿', '小组评审并修改'] },
    { title: '实施与验证', tasks: ['按计划实施', '记录过程和结果'] },
    { title: '提交与答辩', tasks: ['整理报告', '准备演示材料'] },
  ] },
]

function App() {
  const [initialLoad] = useState(loadInitialProjects)
  const [projects, setProjects] = useState<Project[]>(initialLoad.projects)
  const [today, setToday] = useState(localDateString)
  const [page, setPage] = useState<'home' | 'projects' | 'calendar' | 'stats' | 'templates'>('home')
  const [projectView, setProjectView] = useState<'list' | 'kanban' | 'timeline'>('list')
  const [taskFilter, setTaskFilter] = useState<{ status: 'all' | Status; priority: 'all' | Priority; tag: string }>({ status: 'all', priority: 'all', tag: '' })
  const [showStageModal, setShowStageModal] = useState<{ stage?: Stage } | null>(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [reviews, setReviews] = useState<Review[]>(() => loadStoredReviews(null))
  const [reviewOwnerId, setReviewOwnerId] = useState<string | null>(null)
  const [reviewForm, setReviewForm] = useState({ done: '', unfinished: '', reasons: '', next: '' })
  const [activeProjectId, setActiveProjectId] = useState(initialLoad.projects[0]?.id ?? '')
  const [selectedTask, setSelectedTask] = useState<{ projectId: string; stageId: string; taskId: string } | null>(null)
  const [expandedStages, setExpandedStages] = useState<string[]>(['st2', 'st3'])
  const [search, setSearch] = useState('')
  const [showProjectModal, setShowProjectModal] = useState(false)
  const [showTaskModal, setShowTaskModal] = useState<{ stageId: string; task?: Task } | null>(null)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [toast, setToast] = useState('')
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [localStatus, setLocalStatus] = useState<SaveStatus>('idle')
  const [draftPending, setDraftPending] = useState(false)
  const [cloudStatus, setCloudStatus] = useState<SaveStatus>('idle')
  const [cloudLoadStatus, setCloudLoadStatus] = useState<CloudLoadStatus>('idle')
  const [cloudRepairPending, setCloudRepairPending] = useState(false)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [conflictConfirm, setConflictConfirm] = useState(false)
  const [tabConflict, setTabConflict] = useState<TabConflict | null>(null)
  const [tabConflictOpen, setTabConflictOpen] = useState(false)
  const [tabConflictConfirm, setTabConflictConfirm] = useState(false)
  const [localSourceConflict, setLocalSourceConflict] = useState<LocalSourceConflict | null>(null)
  const [localSourceOpen, setLocalSourceOpen] = useState(false)
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false)
  const [remoteUpdateAvailable, setRemoteUpdateAvailable] = useState(false)
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)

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
  const cloudInFlightRef = useRef(false)
  const cloudDebounceRef = useRef<number | null>(null)
  const cloudRetryTimerRef = useRef<number | null>(null)
  const cloudRetryCountRef = useRef(0)
  const cloudRetryExhaustedRef = useRef(false)
  const cloudRepairPendingRef = useRef(false)
  const cloudLoadStatusRef = useRef<CloudLoadStatus>('idle')
  const cloudLoadEpochRef = useRef(0)
  const allowLocalConflictRef = useRef(false)
  const draftRef = useRef<CloudDraft | null>(null)
  const draftStampRef = useRef<string | null>(null)
  const tabIdRef = useRef(getTabId())
  const authSeqRef = useRef(0)
  const savePausedRef = useRef(false)
  const remotePendingRef = useRef<{ version: number; projects: Project[]; updatedAt: string | null } | null>(null)
  const resyncRef = useRef(false)
  const pendingLoadRef = useRef<PendingLoad | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const draftErrorNotifiedRef = useRef(false)
  const userRef = useRef<{ id: string | null; email: string | null }>({ id: null, email: null })
  const projectsRef = useRef(projects)
  const startupHandledRef = useRef(false)
  const localErrorNotifiedRef = useRef(false)
  const localWriteBlockedRef = useRef(false)

  const workProjects = useMemo(() => projects.filter(p => !p.isTemplate), [projects])
  const templates = useMemo(() => projects.filter(p => p.isTemplate), [projects])
  const liveProjects = useMemo(() => workProjects.filter(p => p.status !== 'archived'), [workProjects])
  const sortedLiveProjects = useMemo(() => [...liveProjects].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))), [liveProjects])
  const activeProject = workProjects.find(p => p.id === activeProjectId) || workProjects[0]
  const selected = selectedTask ? (() => {
    const p = projects.find(x => x.id === selectedTask.projectId)
    const s = p?.stages.find(x => x.id === selectedTask.stageId)
    const t = s?.tasks.find(x => x.id === selectedTask.taskId)
    return p && s && t ? { project: p, stage: s, task: t } : null
  })() : null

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
    const onOnline = () => { setOffline(false); void resumeSync('online') }
    const onOffline = () => setOffline(true)
    const onVisible = () => { if (document.visibilityState === 'visible') void resumeSync('visible') }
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
      const userId = userRef.current.id
      if (!userId || !event.key) return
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
      const id = session?.user?.id ?? null
      const email = session?.user?.email ?? null
      const previousId = userRef.current.id
      if (id === previousId) { setUserEmail(email); return }
      const interactive = event === 'SIGNED_IN' && previousId === null
      epochRef.current += 1
      resetSyncState()
      allowLocalConflictRef.current = interactive
      if (!id || (previousId !== null && previousId !== id)) revRef.current = 0
      userRef.current = { id, email }
      setUserEmail(email)
      if (id !== previousId) {
        setReviewOwnerId(id)
        setReviews(loadStoredReviews(id))
      }
      if (!id) {
        applyDemoOnLogout()
        return
      }
      cloudLoadStatusRef.current = 'loading'
      setCloudLoadStatus('loading')
      void loadCloud(id, epochRef.current, interactive)
    }
    const initialSeq = ++authSeqRef.current
    supabase.auth.getSession().then(({ data }) => applySession(data.session, 'INITIAL_SESSION', initialSeq))
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      // A transient null INITIAL_SESSION must not invalidate getSession().
      if (event === 'INITIAL_SESSION' && !session) return
      const seq = ++authSeqRef.current
      applySession(session, event, seq)
    })
    return () => { disposed = true; listener.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (!supabase || !userEmail) return
    let cancelled = false
    let channel: RealtimeChannel | null = null
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled || !data.user) return
      const userId = data.user.id
      channel = supabase.channel(`planflow-${userId}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_projects', filter: `user_id=eq.${userId}` }, payload => {
          if (userRef.current.id !== userId) return
          if (cloudLoadStatusRef.current !== 'ready') return
          if (savePausedRef.current || conflict || tabConflict) return
          const row = payload.new as { projects?: unknown; version?: unknown; updated_at?: unknown }
          if (!Array.isArray(row.projects)) return
          if (typeof row.version !== 'number' || !Number.isFinite(row.version)) return
          if (row.version <= cloudBaseVersionRef.current) return
          const normalized = normalizeProjects(row.projects)
          if (row.projects.length > 0 && normalized.projects.length === 0) {
            notify('云端推送的数据无法识别，已忽略')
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
          const dirty = isCloudDirty()
          const decision = decideRemoteUpdate({
            baseVersion: cloudBaseVersionRef.current,
            incomingVersion: row.version,
            incomingProjects: remote,
            localProjects: projectsRef.current,
            ackProjects: cloudAckProjectsRef.current,
            localDirty: dirty,
          })
          if (decision === 'ignore') return
          if (decision === 'ack') {
            persistAck(row.version, updatedAt, remote)
            clearSyncedDraft(remote)
            setRemoteUpdateAvailable(false)
            if (cloudPendingRef.current) scheduleCloudFlush(0)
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
        })
        .subscribe(status => {
          if (status === 'SUBSCRIBED') void resumeSync('subscribed')
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            notify('实时同步连接中断，恢复后将重新检查云端版本')
          }
        })
    })
    return () => { cancelled = true; if (channel) void supabase.removeChannel(channel) }
  }, [userEmail])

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
    const draft = draftRef.current
    if (!userId || !draft || !valuesEqual(draft.projects, acked)) return
    if (clearDraft(userId, draft.stamp)) {
      draftRef.current = null
      draftStampRef.current = null
      setDraftPending(false)
      setLocalStatus('saved')
    }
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
    cloudDebounceRef.current = null
    cloudRetryTimerRef.current = null
    cloudInFlightRef.current = false
    cloudPendingRef.current = null
    cloudAckedRevRef.current = 0
    cloudBaseVersionRef.current = 0
    cloudAckProjectsRef.current = null
    cloudAckUpdatedAtRef.current = null
    cloudSnapshotRef.current = null
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    cloudLoadStatusRef.current = 'idle'
    cloudLoadEpochRef.current = 0
    allowLocalConflictRef.current = false
    draftRef.current = null
    draftStampRef.current = null
    savePausedRef.current = false
    remotePendingRef.current = null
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

  async function flushCloud() {
    if (!supabase) return
    if (cloudInFlightRef.current) return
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
    cloudInFlightRef.current = true
    setCloudStatus('saving')
    let saved = false
    try {
      const { data, error } = await supabase.rpc('save_user_projects', {
        p_projects: JSON.parse(pending.payload) as Project[],
        p_base_version: baseVersion,
      })
      if (epoch !== epochRef.current) return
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
        return
      }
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
      if (epoch !== epochRef.current) return
      if (isMigrationError(error)) {
        cloudRetryExhaustedRef.current = true
        setCloudStatus('error')
        notify('云端同步尚未就绪：请先在 Supabase 执行第二阶段迁移（version + save_user_projects）')
        return
      }
      setCloudStatus('error')
      scheduleCloudRetry(error)
    } finally {
      if (epoch === epochRef.current) {
        cloudInFlightRef.current = false
        if (saved && cloudPendingRef.current && cloudAckedRevRef.current < revRef.current) scheduleCloudFlush(0)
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
    savePausedRef.current = false
    if (cloudRetryTimerRef.current) {
      window.clearTimeout(cloudRetryTimerRef.current)
      cloudRetryTimerRef.current = null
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
    if (conflict) { setConflictOpen(true); return }
    if (tabConflict) { setTabConflictOpen(true); return }
    if (localSourceConflict) return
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
    const merge = mergeProjectDocuments(args.base, args.local, args.remote)
    const canAutoMerge = args.reason !== 'load' && args.reason !== 'tab' && merge.conflicts.length === 0
    if (canAutoMerge) {
      persistAck(args.remoteVersion, args.updatedAt, args.remote)
      applyLocalProjects(merge.merged, { baseVersion: args.remoteVersion, bumpRev: true, writeDraft: true, status: 'saved' })
      savePausedRef.current = false
      setRemoteUpdateAvailable(false)
      queueCloudSave(merge.merged, args.remoteVersion, { bumpRev: false })
      notify('已自动合并云端更新')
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
    applyLocalProjects(source.projects, { baseVersion, bumpRev: true, writeDraft: true, status: 'saved' })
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
    const { data, error } = await supabase
      .from('user_projects')
      .select('projects, version, updated_at')
      .eq('user_id', userId)
      .maybeSingle()
    if (epoch !== epochRef.current) return
    if (error) {
      if (candidate) restoreLocalSource(candidate, ack)
      cloudLoadStatusRef.current = 'error'
      setCloudLoadStatus('error')
      notify(`云端数据加载失败：${error.message}`)
      return
    }
    if (!data) {
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (candidate) {
        restoreLocalSource(candidate, ack)
        if (candidate.kind !== 'main') queueCloudSave(projectsRef.current, 0, { bumpRev: false, delay: 0 })
        else setCloudStatus('idle')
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
      return
    }
    await continueCloudLoad(userId, epoch, sources[0] ?? null, ack)
  }

  async function resumeSync(reason: 'online' | 'visible' | 'subscribed' | 'manual' | 'ack') {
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
    if (cloudLoadStatusRef.current !== 'ready') {
      await loadCloud(userRef.current.id, epochRef.current, allowLocalConflictRef.current)
      return
    }
    resyncRef.current = true
    const epoch = epochRef.current
    try {
      const { data, error } = await supabase
        .from('user_projects')
        .select('projects, version, updated_at')
        .eq('user_id', userRef.current.id)
        .maybeSingle()
      if (epoch !== epochRef.current) return
      if (error) {
        setCloudStatus('error')
        return
      }
      if (!data) {
        if (isCloudDirty()) queueCloudSave(projectsRef.current, 0, { bumpRev: false })
        return
      }
      const row = data as { projects?: unknown; version?: unknown; updated_at?: unknown }
      if (typeof row.version !== 'number' || !Array.isArray(row.projects)) return
      const version = row.version
      const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : null
      const normalized = normalizeProjects(row.projects)
      const remote = normalized.projects
      const dirty = isCloudDirty()
      const decision = decideRemoteUpdate({
        baseVersion: cloudBaseVersionRef.current,
        incomingVersion: version,
        incomingProjects: remote,
        localProjects: projectsRef.current,
        ackProjects: cloudAckProjectsRef.current,
        localDirty: dirty,
      })
      if (decision === 'ignore') {
        if (cloudPendingRef.current && !cloudRetryExhaustedRef.current) {
          setCloudStatus('saving')
          scheduleCloudFlush(0)
        }
        return
      }
      if (decision === 'ack') {
        persistAck(version, updatedAt, remote)
        clearSyncedDraft(remote)
        setRemoteUpdateAvailable(false)
        if (cloudPendingRef.current) scheduleCloudFlush(0)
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
    } finally {
      resyncRef.current = false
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
    applyLocalProjects(draft.projects, {
      baseVersion: draft.baseVersion,
      bumpRev: true,
      writeDraft: false,
      status: 'saved',
    })
    setDraftPending(true)
    setCloudStatus('saving')
    scheduleCloudFlush(0)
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
    applyCloudSnapshot(ack.projects, ack.version, ack.updatedAt)
  }


  function updateProjects(updater: (prev: Project[]) => Project[]) {
    const next = updater(projectsRef.current)
    if (valuesEqual(next, projectsRef.current)) return
    revRef.current += 1
    projectsRef.current = next
    if (supabase && userRef.current.id) persistLocalDraft(next, revRef.current)
    setProjects(next)
  }
  function notify(msg: string) {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null
      setToast('')
    }, 2600)
  }
  async function signIn(e: React.FormEvent) {
    e.preventDefault(); if (!supabase) return
    const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
    if (error) notify(error.message); else { setAuthOpen(false); notify('登录成功') }
  }
  async function signUp() {
    if (!supabase) return
    const { error } = await supabase.auth.signUp({ email: authEmail, password: authPassword })
    if (error) notify(error.message); else notify('注册请求已提交，请检查邮箱确认邮件')
  }
  async function signOut() {
    const dirty = Boolean(cloudPendingRef.current) || cloudRepairPendingRef.current || hasUnsyncedCloudContent()
    if (dirty) {
      const confirmed = window.confirm('当前有未同步到云端的修改，退出登录会丢失这些修改。是否先导出备份并退出？')
      if (!confirmed) return
      const exported = downloadJson(projects, `planflow-before-signout-${today}.json`)
      if (!exported && !window.confirm('备份导出失败。仍要退出并丢失未同步修改吗？')) return
    }
    await supabase?.auth.signOut()
    notify('已退出登录')
  }

  function patchProject(projectId: string, fn: (p: Project) => Project) { updateProjects(prev => prev.map(p => p.id === projectId ? fn(p) : p)) }
  function patchTask(projectId: string, stageId: string, taskId: string, fn: (t: Task) => Task) {
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.map(t => t.id === taskId ? fn(t) : t) } : s) }))
  }
  function toggleSubtask(projectId: string, stageId: string, taskId: string, subtaskId: string) {
    patchTask(projectId, stageId, taskId, t => {
      const subtasks = t.subtasks.map(s => s.id === subtaskId ? { ...s, done: !s.done } : s)
      const allDone = subtasks.length > 0 && subtasks.every(s => s.done)
      const status: Status = allDone ? 'done' : t.status === 'done' ? 'doing' : t.status
      return applyTaskStatus({ ...t, subtasks }, status)
    })
  }
  function toggleStage(id: string) { setExpandedStages(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]) }
  function createProject(form: HTMLFormElement) {
    const fd = new FormData(form)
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
    const notes = String(fd.get('notes') || '')
    const pinned = fd.get('pinned') === 'on'
    patchProject(editingProject.id, p => {
      const next: Project = { ...p, title: String(fd.get('title')), description: String(fd.get('description')), category: String(fd.get('category')), priority: fd.get('priority') as Priority, status: fd.get('status') as ProjectStatus, startDate: String(fd.get('startDate')), endDate: String(fd.get('endDate')) }
      if (notes) next.notes = notes; else delete next.notes
      if (pinned) next.pinned = true; else delete next.pinned
      return next
    })
    setEditingProject(null); notify('项目已更新')
  }
  function saveStage(form: HTMLFormElement) {
    if (!activeProject || !showStageModal) return
    const fd = new FormData(form)
    const values = { title: String(fd.get('title') || '新阶段'), description: String(fd.get('description') || ''), startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || '') }
    const existing = showStageModal.stage
    const newId = uid()
    patchProject(activeProject.id, p => ({ ...p, stages: existing ? p.stages.map(s => s.id === existing.id ? { ...s, ...values } : s) : [...p.stages, { id: newId, ...values, tasks: [] }] }))
    if (!existing) setExpandedStages(v => [...v, newId])
    setShowStageModal(null); notify(existing ? '阶段已更新' : '阶段已添加')
  }
  function reorderStage(projectId: string, stageId: string, direction: -1 | 1) {
    patchProject(projectId, p => {
      const index = p.stages.findIndex(s => s.id === stageId)
      const target = index + direction
      if (index < 0 || target < 0 || target >= p.stages.length) return p
      const stages = [...p.stages]
      ;[stages[index], stages[target]] = [stages[target], stages[index]]
      return { ...p, stages }
    })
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
  function createFromTemplate(template: Project) {
    const copy = JSON.parse(JSON.stringify(template)) as Project
    copy.id = uid(); copy.title = template.title.replace(/模板$/, '') || '新项目'; copy.isTemplate = false; copy.pinned = false
    copy.stages = copy.stages.map(s => ({ ...s, id: uid(), tasks: s.tasks.map(t => ({ ...t, id: uid(), status: 'todo', completedAt: undefined, subtasks: t.subtasks.map(x => ({ ...x, id: uid(), done: false })), notes: t.notes.map(x => ({ ...x, id: uid() })), resources: t.resources.map(x => ({ ...x, id: uid() })) })) }))
    updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); setPage('projects'); notify('已从模板创建项目')
  }
  function addPresetTemplate(key: string) {
    const preset = presetTemplates.find(item => item.key === key)
    if (!preset) return
    const stamp = Date.now().toString(36)
    const template: Project = {
      id: uid(), title: preset.title, description: preset.description, category: '模板', color: '#6d75df', priority: 'medium', status: 'active', startDate: today, endDate: '', isTemplate: true,
      stages: preset.stages.map((stage, stageIndex) => ({ id: `${stamp}-s${stageIndex}`, title: stage.title, description: '', startDate: today, endDate: '', tasks: stage.tasks.map((title, taskIndex) => ({ ...emptyTask(), id: `${stamp}-t${stageIndex}-${taskIndex}`, title })) })),
    }
    updateProjects(prev => [template, ...prev]); notify('已添加内置模板，可继续修改')
  }
  function addDemoTemplate(projectId: string) {
    const source = demoProjects.find(item => item.id === projectId)
    if (!source) return
    saveAsTemplate(source)
  }
  function removeTemplate(templateId: string) {
    if (!window.confirm('删除这个模板？不影响已创建的项目。')) return
    updateProjects(prev => prev.filter(p => p.id !== templateId)); notify('模板已删除')
  }
  function removeStage(projectId: string, stageId: string) {
    if (!window.confirm('删除这个阶段及其中的全部任务？')) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.filter(s => s.id !== stageId) })); notify('阶段已删除')
  }
  function saveTask(form: HTMLFormElement) {
    if (!showTaskModal || !activeProject) return
    const fd = new FormData(form); const old = showTaskModal.task
    const parseLines = (key: string) => String(fd.get(key) || '').split('\n').map(x => x.trim()).filter(Boolean)
    const tags = String(fd.get('tags') || '').split(/[,，]/).map(x => x.trim()).filter(Boolean)
    const resources = parseLines('resources').map((line, index) => {
      const [title, url = ''] = line.split('|').map(x => x.trim())
      return { id: old?.resources[index]?.id ?? uid(), title: title || `资料 ${index + 1}`, url }
    })
    const t: Task = { ...(old || emptyTask()), title: String(fd.get('title') || ''), description: String(fd.get('description') || ''), priority: fd.get('priority') as Priority, status: (fd.get('status') as Status) || 'todo', startDate: String(fd.get('startDate') || ''), dueDate: String(fd.get('dueDate') || ''), estimatedHours: Number(fd.get('hours') || 0), actualHours: Number(fd.get('actualHours') || 0), tags, resources, completionCriteria: String(fd.get('criteria') || ''), steps: parseLines('steps'), cautions: parseLines('cautions') }
    const nextTask = applyTaskStatus(t, t.status)
    patchProject(activeProject.id, p => ({ ...p, stages: p.stages.map(s => s.id === showTaskModal.stageId ? { ...s, tasks: old ? s.tasks.map(x => x.id === old.id ? nextTask : x) : [...s.tasks, nextTask] } : s) }))
    setShowTaskModal(null); notify(old ? '任务已更新' : '任务已创建')
  }
  function deleteTask(projectId: string, stageId: string, taskId: string) {
    if (!window.confirm('确定删除这个任务吗？')) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.filter(t => t.id !== taskId) } : s) })); setSelectedTask(null); notify('任务已删除')
  }
  function addSubtask(title: string) {
    if (!selected || !title.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, subtasks: [...t.subtasks, { id: uid(), title: title.trim(), done: false }] }))
    notify('子任务已添加')
  }
  function addNote() {
    if (!selected) return
    const input = document.getElementById('note-input') as HTMLTextAreaElement
    if (!input?.value.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, notes: [{ id: uid(), date: today, content: input.value.trim() }, ...t.notes] }))
    input.value = ''; notify('执行记录已保存')
  }
  function exportData() {
    const ok = downloadJson({ version: 2, exportedAt: new Date().toISOString(), projects, reviews }, `planflow-backup-${today}.json`)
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
        setPendingImport({ projects: normalized, report, stats: projectStats(normalized), reviews: importedReviews })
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
    if (pendingImport.reviews) setReviews(pendingImport.reviews)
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
  function resetDemo() { if (!window.confirm('将当前项目恢复为初始示例数据？当前修改会被覆盖。建议先导出备份。')) return; updateProjects(() => cloneDemo()); setActiveProjectId('demo-thesis'); setSelectedTask(null); notify('示例数据已恢复') }
  function duplicateDemo(p: Project) { const copy = duplicateProject(p, uid, '（我的副本）'); updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); notify('已复制为自己的项目') }

  useEffect(() => {
    try { getStorage()?.setItem(reviewsKey(reviewOwnerId), JSON.stringify(reviews)) } catch { /* ignore */ }
  }, [reviews, reviewOwnerId])

  const todayTasks = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && (x.t.dueDate === today || (x.t.dueDate && x.t.dueDate < today))).slice(0, 5), [liveProjects, today])
  const upcoming = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && x.t.dueDate && x.t.dueDate > today).sort((a,b) => a.t.dueDate.localeCompare(b.t.dueDate)).slice(0, 5), [liveProjects, today])
  const totals = liveProjects.reduce((a,p) => ({ tasks: a.tasks + allTasks(p).length, done: a.done + doneCount(p) }), { tasks: 0, done: 0 })
  const filteredProjects = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return workProjects.filter(p => {
      if (!keyword) return true
      const own = `${p.title} ${p.description} ${p.category} ${p.notes ?? ''}`.toLowerCase().includes(keyword)
      const taskMatch = p.stages.some(s => s.tasks.some(t => `${t.title} ${t.description} ${(t.tags ?? []).join(' ')}`.toLowerCase().includes(keyword)))
      return own || taskMatch
    })
  }, [workProjects, search])
  const searchTasks = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return []
    return workProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t }))))
      .filter(x => `${x.t.title} ${x.t.description} ${(x.t.tags ?? []).join(' ')}`.toLowerCase().includes(keyword))
      .slice(0, 6)
  }, [workProjects, search])
  const reminders = useMemo(() => liveProjects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t }))))
    .filter(x => x.t.status !== 'done' && x.t.dueDate)
    .filter(x => x.t.dueDate <= today || x.t.priority === 'high')
    .sort((a, b) => a.t.dueDate.localeCompare(b.t.dueDate)), [liveProjects, today])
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

  const cloudSession = Boolean(supabase && userEmail)
  const draftUnsynced = cloudSession && (draftPending || cloudRepairPending)
  const syncBusy = cloudSession
    ? cloudLoadStatus === 'loading' || cloudStatus === 'saving'
    : false
  const syncLabelText = !supabase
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
                          : '已连接'
  const syncClickable = cloudSession
    ? Boolean(conflict) || Boolean(tabConflict) || Boolean(localSourceConflict) || cloudLoadStatus === 'conflict' || cloudLoadStatus === 'error' || cloudStatus === 'error' || draftUnsynced || remoteUpdateAvailable || offline
    : localStatus === 'error'
  const syncError = cloudSession
    ? localStatus === 'error' || cloudLoadStatus === 'error' || cloudStatus === 'error'
    : localStatus === 'error'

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

  function resolveKeepLocal() {
    if (!conflict) return
    const remoteRaw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    if (!backupConflictSource(remoteRaw, 'cloud', '云端')) return
    const version = conflict.remoteVersion ?? cloudBaseVersionRef.current
    persistAck(version, conflict.remoteUpdatedAt, conflict.remote)
    applyLocalProjects(conflict.local, { baseVersion: version, bumpRev: true, writeDraft: true, status: 'saved' })
    closeConflictUi()
    queueCloudSave(conflict.local, version, { bumpRev: false })
    notify('已备份云端原始数据；已保留本地修改，正在上传')
  }

  function resolveUseCloud() {
    if (!conflict) return
    if (!backupProjectList(conflict.local, 'local', '本地')) return
    const version = conflict.remoteVersion ?? cloudBaseVersionRef.current
    const raw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    if (conflict.repaired) applyRepairedCloud(conflict.remote, raw, version, conflict.remoteUpdatedAt)
    else applyCloudSnapshot(conflict.remote, version, conflict.remoteUpdatedAt)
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
    persistAck(version, conflict.remoteUpdatedAt, conflict.remote)
    applyLocalProjects(merged, { baseVersion: version, bumpRev: true, writeDraft: true, status: 'saved' })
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
    applyLocalProjects(other.projects, { baseVersion: other.baseVersion, bumpRev: true, writeDraft: false, status: 'saved' })
    savePausedRef.current = false
    setTabConflict(null)
    setTabConflictOpen(false)
    setTabConflictConfirm(false)
    setDraftPending(true)
    if (isCloudDirty()) queueCloudSave(other.projects, other.baseVersion, { bumpRev: false })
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

  async function resolveLocalSource(source: LocalSource) {
    const pending = pendingLoadRef.current
    if (!pending) return
    for (const item of pending.sources) {
      if (item === source) continue
      if (!backupProjectList(item.projects, 'local', `未选择的${item.label}`)) return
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

  return <div className="app-shell">
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileMenu ? 'mobile-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Target size={19}/></div>{!collapsed && <div><b>PlanFlow</b><span>把计划变成进度</span></div>}<button className="icon-btn collapse-btn" onClick={() => setCollapsed(!collapsed)} title="收起导航">{collapsed ? <PanelLeftOpen size={17}/> : <PanelLeftClose size={17}/>}</button></div>
      <div className="nav-label">工作空间</div>
      <nav className="main-nav">
        <NavButton icon={<LayoutDashboard size={18}/>} label="总览" active={page === 'home'} collapsed={collapsed} onClick={() => {setPage('home');setMobileMenu(false)}}/>
        <NavButton icon={<FolderKanban size={18}/>} label="我的项目" active={page === 'projects'} collapsed={collapsed} onClick={() => {setPage('projects');setMobileMenu(false)}} count={liveProjects.length}/>
        <NavButton icon={<Layers size={18}/>} label="项目模板" active={page === 'templates'} collapsed={collapsed} onClick={() => {setPage('templates');setMobileMenu(false)}} count={templates.length}/>
        <NavButton icon={<ListTodo size={18}/>} label="今日任务" active={false} collapsed={collapsed} onClick={() => {setPage('home');setMobileMenu(false)}} count={todayTasks.length}/>
        <NavButton icon={<CalendarDays size={18}/>} label="日历" active={page === 'calendar'} collapsed={collapsed} onClick={() => {setPage('calendar');setMobileMenu(false)}}/>
        <NavButton icon={<Activity size={18}/>} label="复盘统计" active={page === 'stats'} collapsed={collapsed} onClick={() => {setPage('stats');setMobileMenu(false)}}/>
      </nav>
      <div className="sidebar-bottom">
        {!collapsed && <div className="sync-card"><div className="sync-icon"><Cloud size={16}/></div><div><b>{!supabase ? '本地体验模式' : !userEmail ? '连接云端账号' : '云端同步'}</b><span>{!supabase ? '数据保存在当前浏览器' : !userEmail ? '登录后开启多端同步' : syncLabelText}</span></div></div>}
        <NavButton icon={<Settings size={18}/>} label="设置与数据" active={false} collapsed={collapsed} onClick={() => {setPage('stats');setMobileMenu(false)}}/>
        {userEmail ? <NavButton icon={<LogOut size={18}/>} label="退出登录" collapsed={collapsed} onClick={signOut}/> : supabase ? <NavButton icon={<LogIn size={18}/>} label="登录 / 注册" collapsed={collapsed} onClick={() => setAuthOpen(true)}/> : null}
      </div>
    </aside>
    {mobileMenu && <div className="mobile-scrim" onClick={() => setMobileMenu(false)}/>}
    <main className="main-area">
      <header className="topbar"><button className="icon-btn mobile-menu-btn" onClick={() => setMobileMenu(true)}><Menu size={20}/></button><div className="breadcrumb">工作空间 <ChevronRight size={14}/> <b>{page === 'home' ? '总览' : page === 'projects' ? '我的项目' : page === 'calendar' ? '日历' : page === 'templates' ? '项目模板' : '复盘统计'}</b></div><div className="top-actions"><div className="global-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索项目、任务或标签" aria-label="全局搜索"/>{search.trim() && <div className="search-results">{filteredProjects.slice(0,4).map(p=><button key={p.id} onClick={()=>{setActiveProjectId(p.id);setPage('projects');setSearch('')}}><FolderKanban size={14}/><span>{p.title}</span><small>项目</small></button>)}{searchTasks.map(x=><button key={`${x.p.id}-${x.t.id}`} onClick={()=>{setActiveProjectId(x.p.id);setPage('projects');setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id});setSearch('')}}><ListTodo size={14}/><span>{x.t.title}</span><small>{x.p.title}</small></button>)}{filteredProjects.length === 0 && searchTasks.length === 0 && <p className="search-empty">没有匹配结果</p>}</div>}</div><button type="button" className={`sync-status ${syncBusy ? 'busy' : ''} ${syncClickable ? 'clickable' : ''} ${syncError ? 'error' : ''}`} onClick={syncClickable ? handleSyncRetry : undefined} title={syncClickable ? '点击重试同步' : syncLabelText}><span className="sync-dot"/>{syncLabelText}</button><button className="icon-btn bell-btn" title="提醒" onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={18}/>{reminders.length>0&&<span className="bell-badge">{reminders.length>9?'9+':reminders.length}</span>}</button>{notificationsOpen && <div className="notification-panel"><div className="notification-head"><b>提醒</b><button className="text-btn" onClick={()=>setNotificationsOpen(false)}>关闭</button></div><p className="notification-summary">今天 {todayTasks.length} 项到期或逾期，另有 {upcoming.length} 项即将到期。</p>{reminders.slice(0,8).map(x=><button className="notification-item" key={`${x.p.id}-${x.t.id}`} onClick={()=>{setNotificationsOpen(false);setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}}><BellRing size={14}/><span><b>{x.t.title}</b><small>{x.p.title} · {fmt(x.t.dueDate)}{x.t.dueDate<today?' · 已逾期':''}</small></span></button>)}{reminders.length===0&&<p className="search-empty">暂无需要提醒的任务</p>}</div>}<div className="avatar">{userEmail ? userEmail[0].toUpperCase() : 'P'}</div></div></header>
      <div className="content-wrap">
        {page === 'home' && <>
          <div className="welcome-row"><div><div className="eyebrow">{new Date(`${today}T00:00:00`).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}).toUpperCase()}</div><h1>早上好，今天也向目标推进一点。</h1><p>把注意力放在下一步，进度自然会发生。</p></div><button className="primary-btn" onClick={() => setShowProjectModal(true)}><Plus size={17}/> 新建项目</button></div>
          <div className="metric-grid"><Metric icon={<FolderKanban/>} label="项目总数" value={liveProjects.length.toString()} hint={`${liveProjects.filter(p => p.status === 'active').length} 个进行中`} tone="violet"/><Metric icon={<CheckCircle2/>} label="已完成任务" value={totals.done.toString()} hint={`共 ${totals.tasks} 项任务`} tone="green"/><Metric icon={<Target/>} label="整体完成率" value={`${totals.tasks ? Math.round(totals.done/totals.tasks*100) : 0}%`} hint="所有项目汇总" tone="blue"/><Metric icon={<Clock3/>} label="进行中的任务" value={liveProjects.flatMap(allTasks).filter(t=>t.status==='doing').length.toString()} hint={`另有 ${liveProjects.flatMap(allTasks).filter(t=>t.status==='todo').length} 项待开始`} tone="amber"/></div>
          {sortedLiveProjects[0] && <section className="focus-panel panel"><div className="focus-main"><span className="muted-label">当前关注</span><b>{sortedLiveProjects[0].title}</b><small>{sortedLiveProjects[0].stages.find(s=>s.tasks.some(t=>t.status==='doing'))?.title || sortedLiveProjects[0].stages[0]?.title || '准备开始'}</small></div><div className="focus-next"><span className="muted-label">下一项待办</span><b>{allTasks(sortedLiveProjects[0]).find(t=>t.status!=='done')?.title || '全部任务已完成'}</b></div><button className="secondary-btn small" onClick={()=>{setActiveProjectId(sortedLiveProjects[0].id);setPage('projects')}}>进入项目 <ArrowRight size={14}/></button></section>}
          <div className="section-heading"><div><h2>我的项目</h2><p>持续关注的重要目标</p></div><button className="text-btn" onClick={() => setPage('projects')}>查看全部 <ArrowRight size={15}/></button></div>
          <div className="project-grid">{sortedLiveProjects.map(p => <ProjectCard key={p.id} project={p} onClick={() => {setActiveProjectId(p.id);setPage('projects')}} onDuplicate={() => duplicateDemo(p)} onPin={() => togglePinned(p.id)}/>)}</div>
          <div className="home-lower"><section className="panel today-panel"><div className="panel-heading"><div><h3>需要关注</h3><p>逾期或今天到期的任务</p></div><span className="small-count">{todayTasks.length} 项</span></div>{todayTasks.length ? todayTasks.map(x => <TaskLine key={x.t.id} {...x} today={today} onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}} onDone={() => patchTask(x.p.id,x.s.id,x.t.id,t=>applyTaskStatus(t,'done'))}/>) : <EmptyState icon={<CheckCircle2/>} title="今天没有紧急任务" desc="可以利用这段时间推进重要项目。"/>}</section>
            <section className="panel next-panel"><div className="panel-heading"><div><h3>接下来要做</h3><p>按截止日期排列</p></div><CalendarDays size={18} className="muted-icon"/></div>{upcoming.length ? upcoming.map(x => <TaskLine key={x.t.id} {...x} today={today} compact onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}}/> ) : <EmptyState icon={<Sparkles/>} title="计划很清爽" desc="给项目添加截止日期，安排下一步。"/>}</section></div>
        </>}
        {page === 'projects' && <>
          {!activeProject ? <EmptyState icon={<FolderKanban/>} title="还没有项目" desc="创建一个项目，把大目标拆成可以执行的小步骤。" action={<button className="primary-btn" onClick={()=>setShowProjectModal(true)}><Plus size={16}/> 新建项目</button>}/> : <>
            <div className="project-page-title"><button className="back-link" onClick={()=>setPage('home')}><ArrowLeft size={16}/> 总览</button><div className="project-title-row"><div><div className="eyebrow">{activeProject.category} · 项目详情{activeProject.isDemo&&<span className="demo-badge">示例项目</span>}</div><h1>{activeProject.title}</h1><p>{activeProject.description}</p></div><div className="title-actions"><button className={`icon-btn ${activeProject.pinned?'pinned':''}`} title={activeProject.pinned?'取消置顶':'置顶项目'} onClick={()=>togglePinned(activeProject.id)}>{activeProject.pinned?<PinOff size={16}/>:<Pin size={16}/>}</button><button className="secondary-btn" onClick={()=>setEditingProject(activeProject)}><Pencil size={15}/> 编辑项目</button><button className="primary-btn" onClick={()=>setShowStageModal({})}><Plus size={16}/> 添加阶段</button></div></div></div>
            <div className="project-overview panel"><div className="overview-main"><div className="overview-top"><div><div className="project-status-row"><span className={`project-status ${activeProject.status}`}>{projectStatusLabel[activeProject.status]}</span>{activeProject.pinned&&<span className="pin-label"><Pin size={12}/> 已置顶</span>}</div><span className="muted-label">项目整体进度</span><div className="big-progress">{progress(activeProject)}<small>%</small></div></div><div className="overview-dates"><div><span>开始日期</span><b>{fmt(activeProject.startDate)}</b></div><div><span>预计完成</span><b>{fmt(activeProject.endDate)}</b></div></div></div><Progress value={progress(activeProject)} color={activeProject.color}/><div className="progress-foot"><span>{doneCount(activeProject)} / {allTasks(activeProject).length} 个任务已完成</span><span>{activeProject.stages.filter(s=>s.tasks.length>0&&s.tasks.every(t=>t.status==='done')).length} / {activeProject.stages.length} 个阶段完成</span></div></div><div className="overview-next"><div className="next-icon"><Zap size={19}/></div><span>当前项目</span><b>{activeProject.stages.find(s=>s.tasks.some(t=>t.status==='doing'))?.title || '准备开始'}</b><small>下一任务：{allTasks(activeProject).find(t=>t.status!=='done')?.title || '全部完成'}</small></div></div>
            {activeProject.notes && <section className="panel project-notes"><div className="panel-heading"><div><h3>项目备注</h3><p>记录关键背景和约束</p></div></div><p>{activeProject.notes}</p></section>}
            <div className="view-toolbar"><div className="segmented">{[['list','列表'],['kanban','看板'],['timeline','时间轴']].map(([value,label])=><button key={value} className={projectView===value?'active':''} onClick={()=>setProjectView(value as typeof projectView)}>{label}</button>)}</div><div className="task-filters"><select value={taskFilter.status} onChange={e=>setTaskFilter({...taskFilter,status:e.target.value as typeof taskFilter.status})} aria-label="按状态筛选"><option value="all">全部状态</option><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></select><select value={taskFilter.priority} onChange={e=>setTaskFilter({...taskFilter,priority:e.target.value as typeof taskFilter.priority})} aria-label="按优先级筛选"><option value="all">全部优先级</option><option value="high">高优先级</option><option value="medium">中优先级</option><option value="low">低优先级</option></select><label className="tag-filter"><Tag size={14}/><input value={taskFilter.tag} onChange={e=>setTaskFilter({...taskFilter,tag:e.target.value})} placeholder="标签筛选"/></label></div><div className="toolbar-actions"><button className="secondary-btn small" onClick={()=>saveAsTemplate(activeProject)}><Bookmark size={14}/> 存为模板</button><select className="status-select" value={activeProject.status} onChange={e=>setProjectStatus(activeProject.id,e.target.value as ProjectStatus)} aria-label="项目状态">{(['todo','active','paused','done','archived'] as ProjectStatus[]).map(s=><option key={s} value={s}>{projectStatusLabel[s]}</option>)}</select></div></div>
            {projectView === 'list' && <>
            <div className="section-heading stage-heading"><div><h2>项目路线图</h2><p>按阶段拆解目标，逐步推进</p></div><span className="muted-label">{activeProject.stages.length} 个阶段</span></div>
            <div className="stage-list">{displayStages.map((stage,index)=><StageBlock key={stage.id} stage={stage} index={index} project={activeProject} expanded={expandedStages.includes(stage.id)} onToggle={()=>toggleStage(stage.id)} onAddTask={()=>setShowTaskModal({stageId:stage.id})} onEditStage={()=>setShowStageModal({stage})} onDeleteStage={()=>removeStage(activeProject.id,stage.id)} onMoveStage={direction=>reorderStage(activeProject.id,stage.id,direction)} onToggleDone={()=>{const original=activeProject.stages.find(item=>item.id===stage.id);if(original)toggleStageDone(activeProject.id,original)}} onOpenTask={t=>setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:t.id})} onEditTask={t=>setShowTaskModal({stageId:stage.id,task:t})} onDeleteTask={t=>deleteTask(activeProject.id,stage.id,t.id)} onStatus={(t,status)=>patchTask(activeProject.id,stage.id,t.id,x=>applyTaskStatus(x,status))}/>)}</div>
            </>}
            {projectView === 'kanban' && <div className="kanban-board">{(['todo','doing','done','paused'] as Status[]).map(status=><section className="kanban-column" key={status} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const raw=e.dataTransfer.getData('text/plain');if(!raw)return;try{const {stageId,taskId}=JSON.parse(raw) as {stageId:string;taskId:string};patchTask(activeProject.id,stageId,taskId,t=>t.status===status?t:applyTaskStatus(t,status))}catch{/* ignore */}}}><h3><span className={`status-dot ${status}`}/>{statusLabel[status]}<small>{filteredActiveTasks.filter(x=>x.task.status===status).length}</small></h3>{filteredActiveTasks.filter(x=>x.task.status===status).map(({stage,task})=><div className="kanban-card" key={task.id} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',JSON.stringify({stageId:stage.id,taskId:task.id}))} onClick={()=>setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:task.id})} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:task.id})}><b>{task.title}</b><span>{stage.title}</span><div><span className={`priority-label ${task.priority}`}><Flag size={11}/>{priorityLabel[task.priority]}</span>{task.dueDate&&<small>{fmt(task.dueDate)}</small>}</div>{task.tags&&task.tags.length>0&&<div className="tag-row">{task.tags.map(tag=><span key={tag}><Tag size={10}/>{tag}</span>)}</div>}</div>)}</section>)}</div>}
            {projectView === 'timeline' && <ProjectTimeline project={activeProject} today={today} onOpenTask={(stage,task)=>setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:task.id})}/>}
            <div className="project-footer-actions"><button className="secondary-btn" onClick={()=>duplicateDemo(activeProject)}><Copy size={15}/> 复制项目</button><button className="secondary-btn" onClick={()=>saveAsTemplate(activeProject)}><Bookmark size={15}/> 保存为模板</button><button className="danger-text" onClick={()=>{if(window.confirm('确定删除整个项目及其任务吗？')){updateProjects(prev=>prev.filter(p=>p.id!==activeProject.id));setActiveProjectId(workProjects.find(p=>p.id!==activeProject.id)?.id||'');setPage('home')}}}><Trash2 size={15}/> 删除项目</button></div>
          </>}
          <div className="all-projects-strip"><div className="section-heading"><div><h2>切换项目</h2><p>置顶项目排在前面</p></div><button className="primary-btn small" onClick={()=>setShowProjectModal(true)}><Plus size={15}/> 新建</button></div><div className="project-switcher">{[...workProjects].sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))).map(p=><button key={p.id} className={`switch-chip ${activeProject?.id===p.id?'active':''} ${p.status==='archived'?'archived':''}`} onClick={()=>setActiveProjectId(p.id)}><span style={{background:p.color}}/>{p.pinned&&<Pin size={11}/>}{p.title}{p.status==='archived'&&<small>已归档</small>}</button>)}</div></div>
        </>}
        {page === 'calendar' && <CalendarPage projects={liveProjects} today={today} onOpen={(p,s,t)=>{setActiveProjectId(p.id);setSelectedTask({projectId:p.id,stageId:s.id,taskId:t.id})}}/>}
        {page === 'templates' && <><div className="page-heading"><div><div className="eyebrow">START FASTER</div><h1>项目模板</h1><p>把重复使用的项目结构保存为模板，随时套用并继续修改。</p></div><button className="secondary-btn" onClick={()=>setPage('projects')}><FolderKanban size={15}/> 返回项目</button></div><section className="panel preset-panel"><div className="panel-heading"><div><h3>内置模板</h3><p>一键添加，之后可以自由修改</p></div></div><div className="preset-grid">{presetTemplates.map(preset=><button key={preset.key} onClick={()=>addPresetTemplate(preset.key)}><Layers size={16}/><span><b>{preset.title}</b><small>{preset.description}</small></span><Plus size={14}/></button>)}<button onClick={()=>addDemoTemplate('demo-thesis')}><Bookmark size={16}/><span><b>毕业设计模板</b><small>来自内置示例项目</small></span><Plus size={14}/></button><button onClick={()=>addDemoTemplate('demo-learning')}><Bookmark size={16}/><span><b>技能学习模板</b><small>来自内置示例项目</small></span><Plus size={14}/></button></div></section>{templates.length === 0 ? <EmptyState icon={<Layers/>} title="还没有模板" desc="从上方选择内置模板，或在项目页点击「保存为模板」。"/> : <div className="project-grid">{templates.map(template=><article className="project-card template-card" key={template.id}><div className="project-card-top"><div className="project-symbol" style={{background:`${template.color}18`,color:template.color}}><Layers size={19}/></div><span className="project-status">{template.stages.length} 个阶段</span></div><div className="project-card-title">{template.title}</div><p>{template.description || '可复用的项目结构'}</p><div className="template-meta">{template.stages.map(s=><span key={s.id}>{s.title} · {s.tasks.length} 任务</span>)}</div><div className="modal-actions"><button className="danger-text" onClick={()=>removeTemplate(template.id)}><Trash2 size={14}/> 删除</button><button className="secondary-btn small" onClick={()=>setEditingProject(template)}><Pencil size={14}/> 编辑</button><button className="primary-btn small" onClick={()=>createFromTemplate(template)}><Plus size={14}/> 使用模板</button></div></article>)}</div>}</>}
        {page === 'stats' && <StatsPage projects={liveProjects} totals={totals} today={today} reviews={reviews} reviewForm={reviewForm} setReviewForm={setReviewForm} onSaveReview={()=>{if(!Object.values(reviewForm).some(v=>v.trim())){notify('请至少填写一项复盘内容');return}const review:Review={id:uid(),weekStart:weekStartOf(today),...reviewForm,createdAt:new Date().toISOString()};setReviews(prev=>[review,...prev]);setReviewForm({done:'',unfinished:'',reasons:'',next:''});notify('本周复盘已保存')}} onDeleteReview={id=>setReviews(prev=>prev.filter(r=>r.id!==id))} onExport={exportData} onImport={importData} onReset={resetDemo} userEmail={userEmail} onLogin={()=>setAuthOpen(true)}/>}
      </div>
      <footer className="footer"><span>PlanFlow · 把计划变成进度</span><span>{supabase ? (userEmail ? '云端数据空间' : '尚未登录') : '本地体验版'} · v1.0</span></footer>
    </main>

    {selected && <TaskDrawer project={selected.project} stage={selected.stage} task={selected.task} onClose={()=>setSelectedTask(null)} onToggleSubtask={id=>toggleSubtask(selected.project.id,selected.stage.id,selected.task.id,id)} onStatus={status=>patchTask(selected.project.id,selected.stage.id,selected.task.id,t=>applyTaskStatus(t,status))} onAddNote={addNote} onAddSubtask={addSubtask} onEdit={()=>{setShowTaskModal({stageId:selected.stage.id,task:selected.task});setSelectedTask(null)}} onDelete={()=>deleteTask(selected.project.id,selected.stage.id,selected.task.id)}/>}
    {showProjectModal && <ProjectModal onClose={()=>setShowProjectModal(false)} onSubmit={createProject}/>}
    {editingProject && <ProjectModal project={editingProject} onClose={()=>setEditingProject(null)} onSubmit={saveProject}/>}
    {showTaskModal && <TaskModal task={showTaskModal.task} onClose={()=>setShowTaskModal(null)} onSubmit={saveTask}/>}
    {showStageModal && <StageModal stage={showStageModal.stage} onClose={()=>setShowStageModal(null)} onSubmit={saveStage}/>}
    {authOpen && <Modal title="登录 PlanFlow" onClose={()=>setAuthOpen(false)}><form className="form-stack" onSubmit={signIn}><p className="form-hint">使用 Supabase 账号在不同设备间同步你的项目。</p><label>邮箱<input type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} required placeholder="name@example.com"/></label><label>密码<input type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)} required minLength={6} placeholder="至少 6 位"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={signUp}>注册账号</button><button className="primary-btn" type="submit"><LogIn size={15}/> 登录</button></div></form></Modal>}
    {conflict && conflictOpen && <Modal title="检测到同步冲突" onClose={dismissConflict}><div className="form-stack"><p className="form-hint">{conflict.reason === 'load' ? '云端已有数据，本地也存在未同步的数据。' : conflict.reason === 'save' ? '保存时发现云端已被其他设备更新。' : '收到云端更新，与本地修改重叠。'}请选择保留方式；继续前会自动备份将被放弃的数据。</p><div className="criteria-box">{conflict.remoteLabel}：{projectStats(conflict.remote).projects} 个项目 · {projectStats(conflict.remote).stages} 个阶段 · {projectStats(conflict.remote).tasks} 个任务{conflict.remoteVersion !== null && <> · 版本 {conflict.remoteVersion}</>}<br/>本地：{projectStats(conflict.local).projects} 个项目 · {projectStats(conflict.local).stages} 个阶段 · {projectStats(conflict.local).tasks} 个任务</div>{conflict.conflicts.length > 0 && <div className="conflict-warning">重叠项目：{conflict.conflicts.map(c => conflict.local.find(p => p.id === c.id)?.title || conflict.remote.find(p => p.id === c.id)?.title || c.id).join('、')}。选择「保留双方」会为重叠项目生成副本。</div>}{conflictConfirm ? <><div className="conflict-warning">使用云端数据将丢弃本地未保存的修改（含未同步内容），且无法从本地恢复。确定继续吗？</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(false)}>取消</button><button type="button" className="danger-btn" onClick={resolveUseCloud}>确认使用云端数据（丢弃本地修改）</button></div></> : <div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissConflict}>稍后处理</button><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(true)}>使用云端数据</button><button type="button" className="secondary-btn" onClick={resolveKeepBoth}>保留双方</button><button type="button" className="primary-btn" onClick={resolveKeepLocal}>保留本地修改</button></div>}</div></Modal>}
    {tabConflict && tabConflictOpen && <Modal title="另一标签页也在修改" onClose={dismissTabConflict}><div className="form-stack"><p className="form-hint">检测到另一个标签页写入了不同的草稿，本标签页已暂停自动同步。继续前会自动备份将被放弃的数据。</p><div className="criteria-box">本标签页：{projectStats(tabConflict.localProjects).projects} 个项目 · {projectStats(tabConflict.localProjects).tasks} 个任务<br/>另一标签页：{projectStats(tabConflict.other.projects).projects} 个项目 · {projectStats(tabConflict.other.projects).tasks} 个任务</div>{tabConflictConfirm ? <><div className="conflict-warning">使用另一标签页的数据会丢弃本标签页当前修改。确定继续吗？</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setTabConflictConfirm(false)}>取消</button><button type="button" className="danger-btn" onClick={resolveTabUseOther}>确认使用另一标签页数据</button></div></> : <div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissTabConflict}>稍后处理</button><button type="button" className="secondary-btn" onClick={()=>setTabConflictConfirm(true)}>使用另一标签页</button><button type="button" className="secondary-btn" onClick={resolveTabKeepBoth}>保留双方</button><button type="button" className="primary-btn" onClick={resolveTabKeepLocal}>保留本标签页</button></div>}</div></Modal>}
    {localSourceConflict && localSourceOpen && <Modal title="发现多份未同步数据" onClose={dismissLocalSource}><div className="form-stack"><p className="form-hint">本机存在多份来源不同的数据。请选择要继续使用的一份，其他来源会先备份；也可以合并全部。</p>{localSourceConflict.sources.map((source, index) => <div className="criteria-box" key={`${source.kind}-${index}`}><b>{source.label}</b><br/>{projectStats(source.projects).projects} 个项目 · {projectStats(source.projects).stages} 个阶段 · {projectStats(source.projects).tasks} 个任务<div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>void resolveLocalSource(source)}>使用此数据</button></div></div>)}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissLocalSource}>稍后处理</button>{localSourceConflict.sources.length > 1 && <button type="button" className="primary-btn" onClick={()=>void mergeLocalSources()}>合并全部并继续</button>}</div></div></Modal>}
    {pendingImport && <Modal title="确认导入数据" onClose={cancelImport}><div className="form-stack"><p className="form-hint">导入将覆盖当前全部项目和任务。确认前会自动备份当前数据；任一备份失败都会取消导入。</p><div className="criteria-box">将导入：{pendingImport.stats.projects} 个项目 · {pendingImport.stats.stages} 个阶段 · {pendingImport.stats.tasks} 个任务</div>{pendingImport.report.changed && <div className="conflict-warning">数据校验：补全 {pendingImport.report.repaired} 处，忽略 {pendingImport.report.dropped} 条无效条目。原始文件建议保留。</div>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={cancelImport}>取消</button><button type="button" className="primary-btn" onClick={confirmImport}><Check size={15}/> 确认导入</button></div></div></Modal>}
    {toast && <div className="toast"><CheckCircle2 size={17}/>{toast}</div>}
    <nav className="mobile-bottom-nav"><button className={page==='home'?'active':''} onClick={()=>setPage('home')}><LayoutDashboard size={18}/><span>总览</span></button><button className={page==='projects'?'active':''} onClick={()=>setPage('projects')}><FolderKanban size={18}/><span>项目</span></button><button className={page==='calendar'?'active':''} onClick={()=>setPage('calendar')}><CalendarDays size={18}/><span>日历</span></button><button className={page==='templates'?'active':''} onClick={()=>setPage('templates')}><Layers size={18}/><span>模板</span></button><button className={page==='stats'?'active':''} onClick={()=>setPage('stats')}><Activity size={18}/><span>复盘</span></button></nav>
  </div>
}

function NavButton({icon,label,active,collapsed,onClick,count}:{icon:React.ReactNode;label:string;active?:boolean;collapsed?:boolean;onClick:()=>void;count?:number}) { return <button className={`nav-item ${active?'active':''}`} onClick={onClick} title={collapsed?label:undefined}>{icon}{!collapsed&&<><span>{label}</span>{count!==undefined&&<small>{count}</small>}</>}</button> }
function Metric({icon,label,value,hint,tone}:{icon:React.ReactNode;label:string;value:string;hint:string;tone:string}) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div></div> }
function Progress({value,color}:{value:number;color?:string}) { return <div className="progress-track"><div className="progress-fill" style={{width:`${value}%`,background:color||'var(--accent)'}}/></div> }
function ProjectCard({project,onClick,onDuplicate,onPin}:{project:Project;onClick:()=>void;onDuplicate:()=>void;onPin?:()=>void}) { return <div className="project-card" onClick={onClick} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onClick()}><div className="project-card-top"><div className="project-symbol" style={{background:`${project.color}18`,color:project.color}}><FolderKanban size={19}/></div><div className="project-card-actions">{onPin&&<button className={`icon-btn tiny ${project.pinned?'pinned':''}`} onClick={e=>{e.stopPropagation();onPin()}} title={project.pinned?'取消置顶':'置顶项目'}>{project.pinned?<PinOff size={15}/>:<Pin size={15}/>}</button>}<button className="icon-btn tiny" onClick={e=>{e.stopPropagation();onDuplicate()}} title="复制项目"><MoreHorizontal size={18}/></button></div></div><div className="project-card-title">{project.title}{project.isDemo&&<span className="demo-badge">示例</span>}{project.pinned&&<Pin size={12} className="card-pin"/>}</div><p>{project.description}</p><div className="project-card-meta"><span className={`project-status ${project.status}`}>{projectStatusLabel[project.status]}</span><span>{project.category}</span></div><div className="project-card-progress"><div><span>完成进度</span><b>{progress(project)}%</b></div><Progress value={progress(project)} color={project.color}/></div><div className="project-card-foot"><span><CheckCircle2 size={14}/>{doneCount(project)}/{allTasks(project).length} 任务</span><span><CalendarDays size={14}/>{fmt(project.endDate)}</span></div></div> }
function TaskLine({p,s,t,today,onOpen,onDone,compact}:{p:Project;s:Stage;t:Task;today:string;onOpen:()=>void;onDone?:()=>void;compact?:boolean}) { return <div className="task-line"><button className={`task-check ${t.status==='done'?'checked':''}`} onClick={e=>{e.stopPropagation();onDone?.()}} disabled={!onDone} title={onDone?'标记完成':'查看任务'}>{t.status==='done'?<Check size={13}/>:<Circle size={15}/>}</button><button className="task-line-main" onClick={onOpen}><b>{t.title}</b><span>{p.title} · {s.title}</span></button><div className="task-line-end">{t.dueDate&&<small className={t.dueDate<today?'overdue':''}>{fmt(t.dueDate)}</small>}<PriorityDot priority={t.priority}/></div></div> }
function PriorityDot({priority}:{priority:Priority}) { return <span className={`priority-dot ${priority}`} title={priorityLabel[priority]}/> }
function EmptyState({icon,title,desc,action}:{icon:React.ReactNode;title:string;desc:string;action?:React.ReactNode}) { return <div className="empty-state"><div className="empty-icon">{icon}</div><b>{title}</b><p>{desc}</p>{action}</div> }
function StageBlock({stage,index,project,expanded,onToggle,onAddTask,onEditStage,onDeleteStage,onMoveStage,onToggleDone,onOpenTask,onEditTask,onDeleteTask,onStatus}:{stage:Stage;index:number;project:Project;expanded:boolean;onToggle:()=>void;onAddTask:()=>void;onEditStage:()=>void;onDeleteStage:()=>void;onMoveStage:(direction:-1|1)=>void;onToggleDone:()=>void;onOpenTask:(t:Task)=>void;onEditTask:(t:Task)=>void;onDeleteTask:(t:Task)=>void;onStatus:(t:Task,status:Status)=>void}) {
  const [menu,setMenu]=useState(false)
  const stageDone = stage.tasks.length > 0 && stage.tasks.every(t => t.status === 'done')
  return <section className={`stage-card ${expanded?'expanded':''}`}><div className="stage-head"><button className="stage-toggle" onClick={onToggle}><div className={`stage-number ${stageProgress(stage)===100?'complete':''}`}>{stageProgress(stage)===100?<Check size={15}/>:String(index+1).padStart(2,'0')}</div><div className="stage-info"><div className="stage-title-row"><h3>{stage.title}</h3><span className="stage-count">{stage.tasks.filter(t=>t.status==='done').length}/{stage.tasks.length}</span></div><p>{stage.description}</p><div className="stage-progress-row"><Progress value={stageProgress(stage)} color={project.color}/><span>{stageProgress(stage)}%</span></div><small className="stage-dates">{fmt(stage.startDate)} – {fmt(stage.endDate)}</small></div><ChevronDown className={`stage-chevron ${expanded?'open':''}`} size={18}/></button><div className="stage-actions"><button className="icon-btn tiny" onClick={onAddTask} title="添加任务"><Plus size={17}/></button><div className="menu-wrap"><button className="icon-btn tiny" onClick={()=>setMenu(!menu)}><MoreHorizontal size={18}/></button>{menu&&<div className="mini-menu"><button onClick={()=>{onEditStage();setMenu(false)}}><Pencil size={14}/> 编辑阶段</button><button onClick={()=>{onToggleDone();setMenu(false)}}>{stageDone?<RefreshCw size={14}/>:<CheckCircle2 size={14}/>} {stageDone?'重新打开阶段':'标记阶段完成'}</button><button onClick={()=>{onMoveStage(-1);setMenu(false)}}><ChevronUp size={14}/> 上移阶段</button><button onClick={()=>{onMoveStage(1);setMenu(false)}}><ChevronDownIcon size={14}/> 下移阶段</button><button className="danger-option" onClick={()=>{onDeleteStage();setMenu(false)}}><Trash2 size={14}/> 删除阶段</button></div>}</div></div></div>
    {expanded&&<div className="stage-body">{stage.tasks.length?stage.tasks.map(t=><div className="stage-task" key={t.id}><button className={`task-status-icon ${t.status}`} onClick={()=>onStatus(t,t.status==='done'?'doing':'done')}>{t.status==='done'?<Check size={14}/>:t.status==='doing'?<Play size={13}/>:<Circle size={14}/>}</button><button className="stage-task-main" onClick={()=>onOpenTask(t)}><b className={t.status==='done'?'strike':''}>{t.title}</b><span>{t.description||'点击查看任务详情和执行要求'}</span><div className="task-meta"><span className={`status-pill ${t.status}`}>{statusLabel[t.status]}</span><span><CalendarDays size={12}/>{fmt(t.dueDate)}</span><span><ListTodo size={12}/>{t.subtasks.filter(x=>x.done).length}/{t.subtasks.length} 子任务</span>{t.actualHours!==undefined&&<span><Clock size={12}/>{t.actualHours}h</span>}{t.tags?.map(tag=><span className="task-tag" key={tag}><Tag size={10}/>{tag}</span>)}</div></button><div className="task-actions"><button className="icon-btn tiny" onClick={()=>onEditTask(t)} title="编辑"><Pencil size={14}/></button><button className="icon-btn tiny" onClick={()=>onDeleteTask(t)} title="删除"><Trash2 size={14}/></button><button className="icon-btn tiny open-task" onClick={()=>onOpenTask(t)}><ChevronRight size={17}/></button></div></div>):<div className="stage-empty">这个阶段还没有任务。<button className="text-btn" onClick={onAddTask}>添加第一个任务 <Plus size={14}/></button></div>}<button className="add-task-row" onClick={onAddTask}><Plus size={15}/> 添加任务</button></div>}
  </section>
}
function ProjectTimeline({project,today,onOpenTask}:{project:Project;today:string;onOpenTask:(stage:Stage,task:Task)=>void}) {
  const parse = (value: string) => value ? new Date(`${value}T00:00:00`).getTime() : null
  const dates: number[] = []
  const add = (value: string) => { const time = parse(value); if (time !== null) dates.push(time) }
  add(project.startDate); add(project.endDate); add(today)
  project.stages.forEach(stage => { add(stage.startDate); add(stage.endDate); stage.tasks.forEach(task => { add(task.startDate); add(task.dueDate) }) })
  if (dates.length === 0) return <section className="panel timeline-panel"><EmptyState icon={<Clock/>} title="还没有时间安排" desc="给阶段或任务设置开始和截止日期后，这里会显示时间轴。"/></section>
  const min = Math.min(...dates) - 86400000
  const max = Math.max(...dates) + 86400000
  const span = Math.max(86400000, max - min)
  const left = (value: string) => { const time = parse(value); return time === null ? 0 : Math.max(0, Math.min(100, (time - min) / span * 100)) }
  const width = (start: string, end: string) => Math.max(1.5, left(end || start) - left(start))
  const ticks = Array.from({ length: 6 }, (_, index) => new Date(min + span * index / 5).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }))
  return <section className="panel timeline-panel"><div className="panel-heading"><div><h3>项目时间轴</h3><p>按阶段和任务日期查看长期安排</p></div><CalendarDays size={18} className="muted-icon"/></div><div className="timeline-axis">{ticks.map(tick=><span key={tick}>{tick}</span>)}</div><div className="timeline-today" style={{left:`${left(today)}%`}} title="今天"/>{project.stages.map(stage=><div className="timeline-stage" key={stage.id}><div className="timeline-stage-label"><b>{stage.title}</b><small>{stage.startDate||'未设置'} – {stage.endDate||'未设置'}</small></div><div className="timeline-track">{(stage.startDate||stage.endDate)&&<div className="timeline-bar stage" style={{left:`${left(stage.startDate||stage.endDate)}%`,width:`${width(stage.startDate||stage.endDate,stage.endDate||stage.startDate)}%`,background:project.color}}/>}</div>{stage.tasks.map(task=><div className="timeline-task" key={task.id}><button onClick={()=>onOpenTask(stage,task)}>{task.title}</button><div className="timeline-track">{task.startDate||task.dueDate ? <div className={`timeline-bar task ${task.status}`} style={{left:`${left(task.startDate||task.dueDate)}%`,width:`${width(task.startDate||task.dueDate,task.dueDate||task.startDate)}%`}}/> : <small>未设置日期</small>}</div></div>)}</div>)}</section>
}

function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}) { return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><div className="modal"><div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={19}/></button></div>{children}</div></div> }
function ProjectModal({project,onClose,onSubmit}:{project?:Project;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={project?'编辑项目':'创建新项目'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>项目名称<input name="title" required defaultValue={project?.title} placeholder="例如：本科毕业设计"/></label><label>项目简介<textarea name="description" rows={3} defaultValue={project?.description} placeholder="描述这个项目要达成什么目标"/></label><div className="form-two"><label>项目分类<input name="category" defaultValue={project?.category||'个人项目'} placeholder="学习 / 工作 / 生活"/></label><label>优先级<select name="priority" defaultValue={project?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label></div><div className="form-two"><label>项目状态<select name="status" defaultValue={project?.status||'active'}>{(['todo','active','paused','done','archived'] as ProjectStatus[]).map(s=><option key={s} value={s}>{projectStatusLabel[s]}</option>)}</select></label><label className="checkbox-line"><input name="pinned" type="checkbox" defaultChecked={project?.pinned}/> 置顶显示</label></div><div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={project?.startDate||localDateString()}/></label><label>预计结束<input name="endDate" type="date" defaultValue={project?.endDate}/></label></div>{!project&&<label>主题颜色<input name="color" type="color" defaultValue="#6d75df"/></label>}<label>项目备注<textarea name="notes" rows={3} defaultValue={project?.notes} placeholder="记录背景、约束或重要说明"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {project?'保存修改':'创建项目'}</button></div></form></Modal> }
function TaskModal({task,onClose,onSubmit}:{task?:Task;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={task?'编辑任务':'添加任务'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>任务名称<input name="title" required defaultValue={task?.title} placeholder="例如：整理实验数据"/></label><label>任务描述<textarea name="description" rows={2} defaultValue={task?.description} placeholder="这项任务需要完成什么？"/></label><div className="form-two"><label>优先级<select name="priority" defaultValue={task?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label><label>任务状态<select name="status" defaultValue={task?.status||'todo'}><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></select></label></div><div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={task?.startDate}/></label><label>截止日期<input name="dueDate" type="date" defaultValue={task?.dueDate}/></label></div><div className="form-two"><label>预计耗时（小时）<input name="hours" type="number" min="0" step="0.5" defaultValue={task?.estimatedHours||2}/></label><label>实际耗时（小时）<input name="actualHours" type="number" min="0" step="0.5" defaultValue={task?.actualHours??0}/></label></div><label>标签 <small>用逗号分隔</small><input name="tags" defaultValue={(task?.tags??[]).join('，')} placeholder="论文，实验，高价值"/></label><label>执行步骤 <small>每行一项</small><textarea name="steps" rows={4} defaultValue={task?.steps.join('\n')} placeholder={'确认数据来源\n整理文件目录\n检查结果'}/></label><label>注意事项 <small>每行一项</small><textarea name="cautions" rows={3} defaultValue={task?.cautions.join('\n')} placeholder={'保留原始文件\n记录使用的参数'}/></label><label>参考资料 <small>每行一项，格式：标题 | 链接</small><textarea name="resources" rows={3} defaultValue={task?.resources.map(r=>`${r.title}${r.url?` | ${r.url}`:''}`).join('\n')} placeholder={'实验手册 | https://example.com\n本地数据目录 | D:\\data'}/></label><label>完成标准<textarea name="criteria" rows={2} defaultValue={task?.completionCriteria} placeholder="怎样才算真正完成？"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> 保存任务</button></div></form></Modal> }
function StageModal({stage,onClose,onSubmit}:{stage?:Stage;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={stage?'编辑阶段':'添加阶段'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>阶段名称<input name="title" required defaultValue={stage?.title} placeholder="例如：基础实验"/></label><label>阶段说明<textarea name="description" rows={3} defaultValue={stage?.description} placeholder="说明这个阶段要完成什么"/></label><div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={stage?.startDate||localDateString()}/></label><label>结束日期<input name="endDate" type="date" defaultValue={stage?.endDate}/></label></div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {stage?'保存阶段':'添加阶段'}</button></div></form></Modal> }
function TaskDrawer({project,stage,task,onClose,onToggleSubtask,onStatus,onAddNote,onAddSubtask,onEdit,onDelete}:{project:Project;stage:Stage;task:Task;onClose:()=>void;onToggleSubtask:(id:string)=>void;onStatus:(s:Status)=>void;onAddNote:()=>void;onAddSubtask:(title:string)=>void;onEdit:()=>void;onDelete:()=>void}) {
  const completed=task.subtasks.filter(s=>s.done).length
  return <div className="drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><aside className="task-drawer"><div className="drawer-top"><div className="drawer-breadcrumb">{project.title} <ChevronRight size={13}/> {stage.title}</div><div className="drawer-tools"><button className="icon-btn" onClick={onEdit}><Pencil size={16}/></button><button className="icon-btn" onClick={onDelete}><Trash2 size={16}/></button><button className="icon-btn" onClick={onClose}><X size={19}/></button></div></div><div className="drawer-content"><div className="drawer-label">任务工作台</div><h2>{task.title}</h2><p className="drawer-desc">{task.description||'暂无任务描述'}</p><div className="drawer-tags"><span className={`status-pill ${task.status}`}>{statusLabel[task.status]}</span><span className={`priority-label ${task.priority}`}><Flag size={12}/>{priorityLabel[task.priority]}</span>{task.startDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.startDate)} 开始</span>}{task.dueDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.dueDate)} 截止</span>}{task.estimatedHours>0&&<span className="tag-muted"><Clock size={13}/>预计 {task.estimatedHours}h{task.actualHours!==undefined?` · 实际 ${task.actualHours}h`:''}</span>}{task.tags?.map(tag=><span className="task-tag" key={tag}><Tag size={11}/>{tag}</span>)}</div><div className="drawer-progress"><div><b>执行进度</b><span>{completed}/{task.subtasks.length} 项子任务</span></div><Progress value={task.subtasks.length?completed/task.subtasks.length*100:task.status==='done'?100:0}/></div>
      <section className="detail-section"><div className="detail-heading"><h3><ListTodo size={17}/> 执行清单</h3><span>{completed}/{task.subtasks.length}</span></div>{task.subtasks.length?task.subtasks.map(s=><label className={`check-row ${s.done?'is-done':''}`} key={s.id}><input type="checkbox" checked={s.done} onChange={()=>onToggleSubtask(s.id)}/><span className="custom-check"><Check size={12}/></span><span>{s.title}</span></label>):<p className="muted-paragraph">还没有子任务，可以在下面添加具体执行项。</p>}<form className="add-subtask-form" onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('subtask') as HTMLInputElement;if(input.value.trim()){onAddSubtask(input.value);input.value=''}}}><input name="subtask" placeholder="添加一个子任务…"/><button className="secondary-btn small" type="submit"><Plus size={13}/> 添加</button></form></section>
      {task.steps.length>0&&<section className="detail-section"><div className="detail-heading"><h3><Play size={17}/> 具体执行步骤</h3></div><ol className="step-list">{task.steps.map((s,i)=><li key={i}><span>{i+1}</span>{s}</li>)}</ol></section>}
      {task.cautions.length>0&&<section className="detail-section caution-section"><div className="detail-heading"><h3><CircleHelp size={17}/> 注意事项</h3></div><ul className="caution-list">{task.cautions.map((s,i)=><li key={i}>{s}</li>)}</ul></section>}
      {task.completionCriteria&&<section className="detail-section"><div className="detail-heading"><h3><Target size={17}/> 完成标准</h3></div><div className="criteria-box">{task.completionCriteria}</div></section>}
      {task.resources.length>0&&<section className="detail-section"><div className="detail-heading"><h3><BookOpen size={17}/> 参考资料</h3></div>{task.resources.map(r=><a className="resource-link" href={r.url} target="_blank" rel="noreferrer" key={r.id}><LinkIcon size={14}/>{r.title}</a>)}</section>}
      <section className="detail-section"><div className="detail-heading"><h3><Activity size={17}/> 执行记录</h3><span>{task.notes.length} 条</span></div><div className="note-editor"><textarea id="note-input" rows={3} placeholder="记录今天推进了什么、遇到什么问题……"/><button className="primary-btn small" onClick={onAddNote}>添加记录</button></div>{task.notes.map(n=><div className="note-item" key={n.id}><span>{fmt(n.date)}</span><p>{n.content}</p></div>)}</section>
      </div><div className="drawer-bottom"><button className="secondary-btn" onClick={()=>onStatus(task.status==='paused'?'doing':'paused')}>{task.status==='paused'?<Play size={15}/>:<Pause size={15}/>} {task.status==='paused'?'继续任务':'暂停任务'}</button><button className="primary-btn" onClick={()=>onStatus(task.status==='done'?'doing':'done')}>{task.status==='done'?<RefreshCw size={15}/>:<Check size={15}/>} {task.status==='done'?'重新打开':'标记完成'}</button></div></aside></div>
}
function CalendarPage({projects,today,onOpen}:{projects:Project[];today:string;onOpen:(p:Project,s:Stage,t:Task)=>void}) {
  const items=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t})))).filter(x=>x.t.dueDate).sort((a,b)=>a.t.dueDate.localeCompare(b.t.dueDate))
  const [month,setMonth]=useState(new Date(`${today}T00:00:00`))
  const [view,setView]=useState<'month'|'week'|'day'>('month')
  const [selected,setSelected]=useState(today)
  const dateString=(date:Date)=>localDateString(date)
  const shift=(amount:number)=>{const next=new Date(month);next.setDate(next.getDate()+(view==='month'?amount*30:view==='week'?amount*7:amount));setMonth(next);if(view!=='month')setSelected(dateString(next))}
  const weekStart=(()=>{const start=new Date(month);start.setDate(start.getDate()-((start.getDay()+6)%7));return start})()
  const weekDays=Array.from({length:7},(_,i)=>{const day=new Date(weekStart);day.setDate(weekStart.getDate()+i);return day})
  const monthDays=Array.from({length:new Date(month.getFullYear(),month.getMonth()+1,0).getDate()},(_,i)=>new Date(month.getFullYear(),month.getMonth(),i+1))
  const monthOffset=(new Date(month.getFullYear(),month.getMonth(),1).getDay()+6)%7
  const selectedItems=items.filter(x=>x.t.dueDate===selected)
  return <><div className="page-heading"><div><div className="eyebrow">PLAN YOUR TIME</div><h1>日历</h1><p>按月、周、日查看任务截止安排，点击日期查看当天任务。</p></div><div className="segmented">{(['month','week','day'] as const).map(value=><button key={value} className={view===value?'active':''} onClick={()=>setView(value)}>{value==='month'?'月':value==='week'?'周':'日'}</button>)}</div></div><section className="panel calendar-panel"><div className="calendar-head"><button className="icon-btn" onClick={()=>shift(-1)}><ArrowLeft size={17}/></button><h2>{view==='month'?`${month.getFullYear()}年${month.getMonth()+1}月`:view==='week'?`${dateString(weekDays[0])} – ${dateString(weekDays[6])}`:selected}</h2><button className="icon-btn" onClick={()=>shift(1)}><ArrowRight size={17}/></button><button className="text-btn" onClick={()=>{setMonth(new Date(`${today}T00:00:00`));setSelected(today)}}>今天</button></div>
    {view==='month'&&<div className="calendar-grid">{['一','二','三','四','五','六','日'].map(d=><div className="calendar-weekday" key={d}>周{d}</div>)}{Array.from({length:monthOffset},(_,i)=><div className="calendar-cell blank" key={`b${i}`}/>)}{monthDays.map(day=>{const date=dateString(day);const dayItems=items.filter(x=>x.t.dueDate===date);return <button className={`calendar-cell ${date===today?'today':''} ${date===selected?'selected':''}`} key={date} onClick={()=>{setSelected(date);setView('day')}}><span className="calendar-day">{day.getDate()}</span>{dayItems.slice(0,2).map(x=><span key={x.t.id} className={`calendar-event ${x.t.status}`} title={x.t.title}>{x.t.title}</span>)}{dayItems.length>2&&<small>+{dayItems.length-2} 项</small>}</button>})}</div>}
    {view==='week'&&<div className="calendar-grid week-grid">{weekDays.map(day=>{const date=dateString(day);const dayItems=items.filter(x=>x.t.dueDate===date);return <div className={`calendar-cell ${date===today?'today':''}`} key={date}><span className="calendar-day">{day.getMonth()+1}/{day.getDate()}</span>{dayItems.map(x=><button key={x.t.id} className={`calendar-event ${x.t.status}`} onClick={()=>onOpen(x.p,x.s,x.t)}>{x.t.title}</button>)}</div>})}</div>}
    {view==='day'&&<div className="day-agenda"><h3>{selected} 的任务</h3>{selectedItems.length===0?<p className="muted-paragraph">当天没有截止任务。</p>:selectedItems.map(x=><TaskLine key={x.t.id} {...x} today={today} onOpen={()=>onOpen(x.p,x.s,x.t)}/>)}</div>}
  </section><section className="panel agenda-panel"><div className="panel-heading"><div><h3>有截止日期的任务</h3><p>按时间顺序排列</p></div></div>{items.slice(0,12).map(x=><TaskLine key={x.t.id} {...x} today={today} onOpen={()=>onOpen(x.p,x.s,x.t)}/>)}</section></> }
function StatsPage({projects,totals,today,reviews,reviewForm,setReviewForm,onSaveReview,onDeleteReview,onExport,onImport,onReset,userEmail,onLogin}:{projects:Project[];totals:{tasks:number;done:number};today:string;reviews:Review[];reviewForm:{done:string;unfinished:string;reasons:string;next:string};setReviewForm:(form:{done:string;unfinished:string;reasons:string;next:string})=>void;onSaveReview:()=>void;onDeleteReview:(id:string)=>void;onExport:()=>void;onImport:(e:React.ChangeEvent<HTMLInputElement>)=>void;onReset:()=>void;userEmail:string|null;onLogin:()=>void}) { const pct=totals.tasks?Math.round(totals.done/totals.tasks*100):0; const all=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t})))); const weekStart=weekStartOf(today); const weeklyDone=all.filter(x=>x.t.status==='done'&&x.t.completedAt&&x.t.completedAt>=weekStart).length; const overdue=all.filter(x=>x.t.status!=='done'&&x.t.dueDate&&x.t.dueDate<today).length; const plannedHours=all.reduce((sum,x)=>sum+x.t.estimatedHours,0); const actualHours=all.reduce((sum,x)=>sum+(x.t.actualHours??0),0); const recent=all.filter(x=>x.t.completedAt).sort((a,b)=>(b.t.completedAt||'').localeCompare(a.t.completedAt||'')).slice(0,6); return <><div className="page-heading"><div><div className="eyebrow">YOUR PROGRESS</div><h1>复盘与设置</h1><p>回顾当前规划进度，并管理你的数据。</p></div></div><div className="stats-grid"><div className="panel stat-large"><span>所有项目任务完成率</span><b>{pct}%</b><Progress value={pct}/><small>已完成 {totals.done} 项 / 共 {totals.tasks} 项</small></div><div className="panel stat-large"><span>本周完成任务</span><b>{weeklyDone}</b><small>自 {weekStart} 起完成的任务</small></div><div className="panel stat-large"><span>逾期任务</span><b className={overdue>0?'danger-number':''}>{overdue}</b><small>需要尽快处理</small></div><div className="panel stat-large"><span>计划 / 实际耗时</span><b>{plannedHours} / {actualHours}<small> h</small></b><small>预计 {plannedHours} 小时 · 实际 {actualHours} 小时</small></div></div><section className="panel stats-projects"><div className="panel-heading"><div><h3>项目进度</h3><p>每个项目的当前完成情况</p></div></div>{projects.map(p=><div className="stat-project-row" key={p.id}><div><b>{p.title}</b><small>{doneCount(p)} / {allTasks(p).length} 个任务 · {projectStatusLabel[p.status]}</small></div><Progress value={progress(p)} color={p.color}/><strong>{progress(p)}%</strong></div>)}</section>{recent.length>0&&<section className="panel"><div className="panel-heading"><div><h3>最近完成任务</h3><p>按完成日期排列</p></div></div><div className="recent-list">{recent.map(x=><div key={x.t.id}><CheckCircle2 size={15}/><span><b>{x.t.title}</b><small>{x.p.title} · {x.t.completedAt}</small></span></div>)}</div></section>}<section className="panel review-panel"><div className="panel-heading"><div><h3>每周复盘</h3><p>记录本周进展和下一步计划 · 复盘记录保存在当前浏览器</p></div><span className="muted-label">本周从 {weekStartOf(today)} 开始</span></div><div className="review-form"><label>本周完成了什么<textarea rows={2} value={reviewForm.done} onChange={e=>setReviewForm({...reviewForm,done:e.target.value})} placeholder="列出已经完成的关键任务"/></label><label>哪些任务没有完成<textarea rows={2} value={reviewForm.unfinished} onChange={e=>setReviewForm({...reviewForm,unfinished:e.target.value})} placeholder="列出未完成的任务"/></label><label>未完成的原因<textarea rows={2} value={reviewForm.reasons} onChange={e=>setReviewForm({...reviewForm,reasons:e.target.value})} placeholder="分析阻碍和原因"/></label><label>下周准备完成什么<textarea rows={2} value={reviewForm.next} onChange={e=>setReviewForm({...reviewForm,next:e.target.value})} placeholder="制定下周重点"/></label><button className="primary-btn" onClick={onSaveReview}><Check size={15}/> 保存本周复盘</button></div>{reviews.length>0&&<div className="review-history"><h4>历史复盘</h4>{reviews.map(review=><article key={review.id}><div><b>{review.weekStart} 起的一周</b><button className="icon-btn tiny" onClick={()=>onDeleteReview(review.id)} title="删除复盘"><Trash2 size={13}/></button></div>{review.done&&<p><strong>完成：</strong>{review.done}</p>}{review.unfinished&&<p><strong>未完成：</strong>{review.unfinished}</p>}{review.reasons&&<p><strong>原因：</strong>{review.reasons}</p>}{review.next&&<p><strong>下周：</strong>{review.next}</p>}</article>)}</div>}</section><section className="panel settings-panel"><div className="panel-heading"><div><h3>数据与账号</h3><p>管理数据备份和云端同步</p></div></div><div className="setting-row"><div className="setting-icon"><Cloud size={18}/></div><div><b>云端同步</b><small>{userEmail?`当前账号：${userEmail}`:'当前使用本地模式。配置 Supabase 并登录后可开启多端同步。'}</small></div>{userEmail?<span className="status-pill done">已连接</span>:<button className="secondary-btn small" onClick={onLogin}>登录账号</button>}</div><div className="setting-row"><div className="setting-icon"><Download size={18}/></div><div><b>导出数据备份</b><small>将项目、阶段、任务和执行记录导出为 JSON 文件。</small></div><button className="secondary-btn small" onClick={onExport}>导出 JSON</button></div><div className="setting-row"><div className="setting-icon"><Archive size={18}/></div><div><b>导入数据备份</b><small>从之前导出的 PlanFlow JSON 文件恢复数据。</small></div><label className="secondary-btn small file-button">选择文件<input type="file" accept="application/json,.json" onChange={onImport}/></label></div><div className="setting-row"><div className="setting-icon"><RefreshCw size={18}/></div><div><b>恢复示例数据</b><small>重新载入内置毕业设计和学习计划示例。当前修改将被覆盖。</small></div><button className="secondary-btn small" onClick={onReset}>恢复示例</button></div></section></> }
export default App
