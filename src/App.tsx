import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, Archive, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, Circle, CircleHelp, Clock3, Cloud, Copy, Download,
  FolderKanban, LayoutDashboard, ListTodo, LogIn, LogOut, Menu, MoreHorizontal,
  Pencil, Plus, RefreshCw, Settings, Sparkles, Target, Trash2, X, Zap,
  BookOpen, Link as LinkIcon, Play, Pause, Flag, PanelLeftClose, PanelLeftOpen
} from 'lucide-react'
import type { Priority, Project, Stage, Status, Task } from './types'
import { cloneDemo } from './data'
import { formatMonthDay, localDateString } from './date'
import { normalizeProjects, type NormalizeReport } from './normalize'
import { applyTaskStatus } from './taskStatus'
import {
  CONFLICT_BACKUP_PREFIX, CORRUPT_BACKUP_PREFIX, PREIMPORT_BACKUP_PREFIX,
  downloadJson, downloadText, readRawProjects, saveProjects, saveRawBackup
} from './storage'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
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

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function isMeaningfulProjects(list: Project[]): boolean {
  if (list.length === 0) return false
  if (list.some(project => !project.isDemo)) return true
  return stableStringify(list) !== stableStringify(cloneDemo())
}

function App() {
  const [initialLoad] = useState(loadInitialProjects)
  const [projects, setProjects] = useState<Project[]>(initialLoad.projects)
  const [today, setToday] = useState(localDateString)
  const [page, setPage] = useState<'home' | 'projects' | 'calendar' | 'stats'>('home')
  const [activeProjectId, setActiveProjectId] = useState('demo-thesis')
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
  const [cloudStatus, setCloudStatus] = useState<SaveStatus>('idle')
  const [cloudLoadStatus, setCloudLoadStatus] = useState<CloudLoadStatus>('idle')
  const [cloudRepairPending, setCloudRepairPending] = useState(false)
  const [conflict, setConflict] = useState<{ remote: Project[]; remoteRaw: string | null; repaired: boolean; remotePayload: string | null } | null>(null)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [conflictConfirm, setConflictConfirm] = useState(false)
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)

  const revRef = useRef(0)
  const epochRef = useRef(0)
  const lastObservedRef = useRef<string | null>(null)
  const localSnapshotRef = useRef<string | null>(null)
  const cloudSnapshotRef = useRef<string | null>(null)
  const cloudAckedRevRef = useRef(0)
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
  const userRef = useRef<{ id: string | null; email: string | null }>({ id: null, email: null })
  const projectsRef = useRef(projects)
  const startupHandledRef = useRef(false)
  const localErrorNotifiedRef = useRef(false)
  const localWriteBlockedRef = useRef(false)

  const activeProject = projects.find(p => p.id === activeProjectId) || projects[0]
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
    const applySession = (session: { user?: { id: string; email?: string | null } } | null, event: string) => {
      if (disposed) return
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
      if (!id) {
        applyRemoteProjects(cloneDemo(), false)
        return
      }
      cloudLoadStatusRef.current = 'loading'
      setCloudLoadStatus('loading')
      void loadCloud(id, epochRef.current, interactive)
    }
    supabase.auth.getSession().then(({ data }) => applySession(data.session, 'INITIAL_SESSION'))
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => applySession(session, event))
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
          if (cloudLoadStatusRef.current !== 'ready') return
          if (userRef.current.id !== userId) return
          const incoming = (payload.new as { projects?: unknown }).projects
          if (!Array.isArray(incoming)) return
          const { projects: normalized, report } = normalizeProjects(incoming)
          if (normalized.length === 0 && incoming.length > 0) {
            notify('云端推送的数据无法识别，已忽略')
            return
          }
          if (report.changed) {
            const backupKey = saveRawBackup(JSON.stringify(incoming), CORRUPT_BACKUP_PREFIX)
            if (!backupKey) {
              notify('云端推送的数据需要修复，但原始数据备份失败，已忽略')
              return
            }
            notify('收到需要修复的云端数据，原始数据已备份')
          }
          const serialized = JSON.stringify(normalized)
          if (serialized === lastObservedRef.current || serialized === cloudSnapshotRef.current) return
          if (cloudPendingRef.current) return
          if (hasUnsyncedCloudContent()) return
          if (report.changed) applyRepairedRemote(normalized, JSON.stringify(incoming))
          else applyRemoteProjects(normalized, true)
        })
        .subscribe()
    })
    return () => { cancelled = true; if (channel) void supabase.removeChannel(channel) }
  }, [userEmail])

  function resetSyncState() {
    if (cloudDebounceRef.current) window.clearTimeout(cloudDebounceRef.current)
    if (cloudRetryTimerRef.current) window.clearTimeout(cloudRetryTimerRef.current)
    cloudDebounceRef.current = null
    cloudRetryTimerRef.current = null
    cloudInFlightRef.current = false
    cloudPendingRef.current = null
    cloudAckedRevRef.current = 0
    cloudSnapshotRef.current = null
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    cloudLoadStatusRef.current = 'idle'
    cloudLoadEpochRef.current = 0
    setCloudStatus('idle')
    setCloudLoadStatus('idle')
    setCloudRepairPending(false)
    setConflict(null)
    setConflictOpen(false)
    setConflictConfirm(false)
  }

  function applyRemoteProjects(next: Project[], markCloudSaved: boolean) {
    const payload = JSON.stringify(next)
    lastObservedRef.current = payload
    if (markCloudSaved) {
      cloudAckedRevRef.current = revRef.current
      cloudSnapshotRef.current = payload
      cloudPendingRef.current = null
      cloudRetryCountRef.current = 0
      cloudRetryExhaustedRef.current = false
      cloudRepairPendingRef.current = false
      setCloudRepairPending(false)
      setCloudStatus('saved')
    }
    projectsRef.current = next
    setProjects(next)
  }

  function applyRepairedRemote(next: Project[], rawPayload: string | null) {
    applyRemoteProjects(next, false)
    cloudAckedRevRef.current = revRef.current - 1
    cloudSnapshotRef.current = rawPayload
    cloudPendingRef.current = null
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = true
    setCloudRepairPending(true)
    setCloudStatus('idle')
  }

  function flushPendingAfterReady() {
    if (cloudPendingRef.current && cloudPendingRef.current.rev > cloudAckedRevRef.current) {
      setCloudStatus('saving')
      scheduleCloudFlush(0)
    }
  }

  function hasUnsyncedCloudContent() {
    const snapshot = cloudSnapshotRef.current
    if (snapshot === null) return false
    return revRef.current > cloudAckedRevRef.current && JSON.stringify(projectsRef.current) !== snapshot
  }

  function scheduleCloudFlush(delay: number) {
    if (cloudDebounceRef.current) window.clearTimeout(cloudDebounceRef.current)
    cloudDebounceRef.current = window.setTimeout(() => {
      cloudDebounceRef.current = null
      void flushCloud()
    }, delay)
  }

  async function flushCloud() {
    if (!supabase) return
    if (cloudInFlightRef.current) return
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
    const userId = userRef.current.id
    cloudInFlightRef.current = true
    setCloudStatus('saving')
    let succeeded = false
    try {
      const { error } = await supabase.from('user_projects').upsert({
        user_id: userId,
        projects: JSON.parse(pending.payload) as Project[],
        updated_at: new Date().toISOString(),
      })
      if (epoch !== epochRef.current) return
      if (error) throw error
      succeeded = true
      cloudAckedRevRef.current = Math.max(cloudAckedRevRef.current, pending.rev)
      cloudSnapshotRef.current = pending.payload
      cloudRetryCountRef.current = 0
      cloudRetryExhaustedRef.current = false
      if (cloudRepairPendingRef.current) {
        cloudRepairPendingRef.current = false
        setCloudRepairPending(false)
      }
      if (cloudPendingRef.current?.rev === pending.rev) cloudPendingRef.current = null
      if (cloudPendingRef.current) {
        setCloudStatus('saving')
      } else {
        setCloudStatus('saved')
      }
    } catch (error) {
      if (epoch !== epochRef.current) return
      setCloudStatus('error')
      scheduleCloudRetry(error)
    } finally {
      if (epoch === epochRef.current) {
        cloudInFlightRef.current = false
        if (succeeded && cloudPendingRef.current && cloudAckedRevRef.current < revRef.current) scheduleCloudFlush(0)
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
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    if (cloudRetryTimerRef.current) {
      window.clearTimeout(cloudRetryTimerRef.current)
      cloudRetryTimerRef.current = null
    }
    if (cloudPendingRef.current) {
      setCloudStatus('saving')
      void flushCloud()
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
    setCloudStatus('saving')
    scheduleCloudFlush(0)
  }

  function handleSyncRetry() {
    if (!supabase || !userRef.current.id) { retryLocalSave(); return }
    if (conflict) { setConflictOpen(true); return }
    if (cloudRepairPendingRef.current && cloudLoadStatusRef.current === 'ready') { uploadRepairedCloud(); return }
    manualRetryCloud()
  }

  async function loadCloud(userId: string, epoch: number, allowLocalConflict: boolean) {
    if (!supabase) return
    if (cloudLoadEpochRef.current === epoch && (cloudLoadStatusRef.current === 'loading' || cloudLoadStatusRef.current === 'ready')) return
    const localMeaningfulAtStart = allowLocalConflict && isMeaningfulProjects(projectsRef.current)
    const hadPendingEdits = Boolean(cloudPendingRef.current && cloudPendingRef.current.rev > cloudAckedRevRef.current)
    const startedRev = revRef.current
    cloudLoadEpochRef.current = epoch
    cloudLoadStatusRef.current = 'loading'
    setCloudLoadStatus('loading')
    const { data, error } = await supabase.from('user_projects').select('projects').eq('user_id', userId).maybeSingle()
    if (epoch !== epochRef.current) return
    if (error) {
      cloudLoadStatusRef.current = 'error'
      setCloudLoadStatus('error')
      notify(`云端数据加载失败：${error.message}`)
      return
    }
    if (!data) {
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (revRef.current > startedRev || hadPendingEdits) {
        if (!cloudPendingRef.current) cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(projectsRef.current) }
        setCloudStatus('saving')
        scheduleCloudFlush(0)
      }
      return
    }
    const rawProjects = (data as { projects?: unknown }).projects
    if (!Array.isArray(rawProjects)) {
      const rawText = JSON.stringify(rawProjects) ?? ''
      const backupKey = rawText ? saveRawBackup(rawText, CORRUPT_BACKUP_PREFIX) : 'empty'
      if (rawText && !backupKey) {
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据格式异常，且原始数据备份失败，已暂停加载；请清理浏览器存储后重试')
        return
      }
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      notify(rawText ? '云端数据格式异常，已跳过加载；原始数据已备份' : '云端数据格式异常，已跳过加载')
      flushPendingAfterReady()
      return
    }
    if (rawProjects.length === 0) {
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      if (revRef.current > startedRev || hadPendingEdits) {
        if (!cloudPendingRef.current) cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(projectsRef.current) }
        setCloudStatus('saving')
        scheduleCloudFlush(0)
      }
      return
    }
    const { projects: normalized, report } = normalizeProjects(rawProjects)
    if (normalized.length === 0) {
      const rawText = JSON.stringify(rawProjects) ?? ''
      const backupKey = rawText ? saveRawBackup(rawText, CORRUPT_BACKUP_PREFIX) : 'empty'
      if (rawText && !backupKey) {
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据无法识别，且原始数据备份失败，已暂停加载；请清理浏览器存储后重试')
        return
      }
      cloudLoadStatusRef.current = 'ready'
      setCloudLoadStatus('ready')
      notify(rawText ? '云端数据无法识别，未应用；原始数据已备份' : '云端数据无法识别，未应用')
      flushPendingAfterReady()
      return
    }
    if (report.changed) {
      const backupKey = saveRawBackup(JSON.stringify(rawProjects), CORRUPT_BACKUP_PREFIX)
      if (!backupKey) {
        cloudLoadStatusRef.current = 'error'
        setCloudLoadStatus('error')
        notify('云端数据需要修复，但原始数据备份失败，已暂停加载；请清理浏览器存储后重试')
        return
      }
      notify(`云端数据已修复（补全 ${report.repaired} 处，忽略 ${report.dropped} 条），原始数据已备份`)
    }
    const localChanged = localMeaningfulAtStart || revRef.current > startedRev || hadPendingEdits
    if (localChanged && stableStringify(normalized) !== stableStringify(projectsRef.current)) {
      cloudLoadStatusRef.current = 'conflict'
      setCloudLoadStatus('conflict')
      setConflict({
        remote: normalized,
        remoteRaw: JSON.stringify(rawProjects),
        repaired: report.changed,
        remotePayload: JSON.stringify(rawProjects),
      })
      setConflictOpen(true)
      return
    }
    if (report.changed) {
      applyRepairedRemote(normalized, JSON.stringify(rawProjects))
    } else {
      applyRemoteProjects(normalized, true)
    }
    cloudLoadStatusRef.current = 'ready'
    setCloudLoadStatus('ready')
  }

  function updateProjects(updater: (prev: Project[]) => Project[]) {
    revRef.current += 1
    const next = updater(projectsRef.current)
    projectsRef.current = next
    setProjects(next)
  }
  function notify(msg: string) { setToast(msg); window.setTimeout(() => setToast(''), 2600) }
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
    const p: Project = { id: uid(), title: String(fd.get('title') || '新项目'), description: String(fd.get('description') || ''), category: String(fd.get('category') || '个人项目'), color: String(fd.get('color') || '#6d75df'), priority: fd.get('priority') as Priority, status: 'active', startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || ''), stages: [{ id: uid(), title: '阶段一', description: '添加阶段说明', startDate: today, endDate: '', tasks: [] }] }
    updateProjects(prev => [p, ...prev]); setActiveProjectId(p.id); setPage('projects'); setShowProjectModal(false); notify('项目已创建')
  }
  function saveProject(form: HTMLFormElement) {
    if (!editingProject) return
    const fd = new FormData(form)
    patchProject(editingProject.id, p => ({ ...p, title: String(fd.get('title')), description: String(fd.get('description')), category: String(fd.get('category')), priority: fd.get('priority') as Priority, startDate: String(fd.get('startDate')), endDate: String(fd.get('endDate')) }))
    setEditingProject(null); notify('项目已更新')
  }
  function addStage(projectId: string) {
    const stage: Stage = { id: uid(), title: '新阶段', description: '补充阶段目标和说明', startDate: today, endDate: '', tasks: [] }
    patchProject(projectId, p => ({ ...p, stages: [...p.stages, stage] })); setExpandedStages(v => [...v, stage.id]); notify('阶段已添加')
  }
  function renameStage(projectId: string, stage: Stage) {
    const name = window.prompt('阶段名称', stage.title); if (!name?.trim()) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stage.id ? { ...s, title: name.trim() } : s) }))
  }
  function removeStage(projectId: string, stageId: string) {
    if (!window.confirm('删除这个阶段及其中的全部任务？')) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.filter(s => s.id !== stageId) })); notify('阶段已删除')
  }
  function saveTask(form: HTMLFormElement) {
    if (!showTaskModal || !activeProject) return
    const fd = new FormData(form); const old = showTaskModal.task
    const parseLines = (key: string) => String(fd.get(key) || '').split('\n').map(x => x.trim()).filter(Boolean)
    const t: Task = { ...(old || emptyTask()), title: String(fd.get('title') || ''), description: String(fd.get('description') || ''), priority: fd.get('priority') as Priority, status: (fd.get('status') as Status) || 'todo', dueDate: String(fd.get('dueDate') || ''), estimatedHours: Number(fd.get('hours') || 0), completionCriteria: String(fd.get('criteria') || ''), steps: parseLines('steps'), cautions: parseLines('cautions') }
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
    const ok = downloadJson(projects, `planflow-backup-${today}.json`)
    notify(ok ? '备份文件已导出' : '导出失败，请检查浏览器下载权限')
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
        if (!Array.isArray(parsed)) throw new Error('根节点不是数组')
        const { projects: normalized, report } = normalizeProjects(parsed)
        if (parsed.length > 0 && normalized.length === 0) throw new Error('没有可用项目')
        setPendingImport({ projects: normalized, report, stats: projectStats(normalized) })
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
  function resetDemo() { if (!window.confirm('将当前项目恢复为初始示例数据？当前修改会被覆盖。建议先导出备份。')) return; updateProjects(() => cloneDemo()); setActiveProjectId('demo-thesis'); setSelectedTask(null); notify('示例数据已恢复') }
  function duplicateDemo(p: Project) { const copy = JSON.parse(JSON.stringify(p)) as Project; copy.id = uid(); copy.title += '（我的副本）'; copy.isDemo = false; copy.stages.forEach(s => { s.id = uid(); s.tasks.forEach(t => { t.id = uid(); t.subtasks.forEach(st => st.id = uid()) }) }); updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); notify('已复制为自己的项目') }

  const todayTasks = useMemo(() => projects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && (x.t.dueDate === today || (x.t.dueDate && x.t.dueDate < today))).slice(0, 5), [projects, today])
  const upcoming = useMemo(() => projects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && x.t.dueDate && x.t.dueDate >= today).sort((a,b) => a.t.dueDate.localeCompare(b.t.dueDate)).slice(0, 5), [projects, today])
  const totals = projects.reduce((a,p) => ({ tasks: a.tasks + allTasks(p).length, done: a.done + doneCount(p) }), { tasks: 0, done: 0 })
  const filteredProjects = projects.filter(p => `${p.title} ${p.description} ${p.category}`.toLowerCase().includes(search.toLowerCase()))

  const cloudSession = Boolean(supabase && userEmail)
  const syncBusy = cloudSession
    ? cloudLoadStatus === 'loading' || cloudStatus === 'saving'
    : false
  const syncLabelText = !supabase
    ? localStatus === 'error' ? '保存失败' : localStatus === 'saved' ? '已保存' : '本地保存'
    : !userEmail
      ? localStatus === 'error' ? '保存失败' : '本地保存'
      : conflict || cloudLoadStatus === 'conflict'
        ? '同步待处理'
        : cloudLoadStatus === 'loading'
          ? '加载云端'
          : cloudLoadStatus === 'error'
            ? '加载失败'
            : cloudStatus === 'error'
              ? '同步失败'
              : cloudRepairPending
                ? '待同步'
                : cloudStatus === 'saving'
                  ? '同步中'
                  : cloudStatus === 'saved'
                    ? '已同步'
                    : '已连接'
  const syncClickable = cloudSession
    ? Boolean(conflict) || cloudLoadStatus === 'conflict' || cloudLoadStatus === 'error' || cloudStatus === 'error' || cloudRepairPending
    : localStatus === 'error'
  const syncError = cloudSession
    ? cloudLoadStatus === 'error' || cloudStatus === 'error'
    : localStatus === 'error'

  function backupConflictSource(raw: string, label: 'cloud' | 'local', name: string): boolean {
    const key = saveRawBackup(raw, CONFLICT_BACKUP_PREFIX)
    const downloaded = downloadText(raw, `planflow-conflict-${label}-${today}.json`)
    if (key || downloaded) return true
    notify(`${name}原始数据备份失败，已取消操作`)
    return false
  }

  function resolveKeepLocal() {
    if (!conflict) return
    const cloudRaw = conflict.remoteRaw ?? JSON.stringify(conflict.remote)
    if (!backupConflictSource(cloudRaw, 'cloud', '云端')) return
    setConflict(null)
    setConflictOpen(false)
    setConflictConfirm(false)
    cloudLoadStatusRef.current = 'ready'
    setCloudLoadStatus('ready')
    cloudAckedRevRef.current = revRef.current - 1
    cloudSnapshotRef.current = null
    cloudRetryCountRef.current = 0
    cloudRetryExhaustedRef.current = false
    cloudRepairPendingRef.current = false
    setCloudRepairPending(false)
    cloudPendingRef.current = { rev: revRef.current, payload: JSON.stringify(projects) }
    setCloudStatus('saving')
    scheduleCloudFlush(0)
    notify('已备份云端原始数据；已保留本地修改，正在上传')
  }

  function resolveUseCloud() {
    if (!conflict) return
    if (!backupConflictSource(JSON.stringify(projects), 'local', '本地')) return
    if (conflict.repaired) applyRepairedRemote(conflict.remote, conflict.remotePayload)
    else applyRemoteProjects(conflict.remote, true)
    cloudLoadStatusRef.current = 'ready'
    setCloudLoadStatus('ready')
    setConflict(null)
    setConflictOpen(false)
    setConflictConfirm(false)
    notify('已备份本地原始数据；已使用云端数据')
  }

  function dismissConflict() {
    setConflictOpen(false)
    setConflictConfirm(false)
    notify('已暂停云端同步，可点击同步状态重新处理')
  }

  return <div className="app-shell">
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileMenu ? 'mobile-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Target size={19}/></div>{!collapsed && <div><b>PlanFlow</b><span>把计划变成进度</span></div>}<button className="icon-btn collapse-btn" onClick={() => setCollapsed(!collapsed)} title="收起导航">{collapsed ? <PanelLeftOpen size={17}/> : <PanelLeftClose size={17}/>}</button></div>
      <div className="nav-label">工作空间</div>
      <nav className="main-nav">
        <NavButton icon={<LayoutDashboard size={18}/>} label="总览" active={page === 'home'} collapsed={collapsed} onClick={() => {setPage('home');setMobileMenu(false)}}/>
        <NavButton icon={<FolderKanban size={18}/>} label="我的项目" active={page === 'projects'} collapsed={collapsed} onClick={() => {setPage('projects');setMobileMenu(false)}} count={projects.length}/>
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
      <header className="topbar"><button className="icon-btn mobile-menu-btn" onClick={() => setMobileMenu(true)}><Menu size={20}/></button><div className="breadcrumb">工作空间 <ChevronRight size={14}/> <b>{page === 'home' ? '总览' : page === 'projects' ? '我的项目' : page === 'calendar' ? '日历' : '复盘统计'}</b></div><div className="top-actions"><button type="button" className={`sync-status ${syncBusy ? 'busy' : ''} ${syncClickable ? 'clickable' : ''} ${syncError ? 'error' : ''}`} onClick={syncClickable ? handleSyncRetry : undefined} title={syncClickable ? '点击重试同步' : syncLabelText}><span className="sync-dot"/>{syncLabelText}</button><button className="icon-btn" title="通知"><Bell size={18}/></button><div className="avatar">{userEmail ? userEmail[0].toUpperCase() : 'P'}</div></div></header>
      <div className="content-wrap">
        {page === 'home' && <>
          <div className="welcome-row"><div><div className="eyebrow">TUESDAY · DECEMBER 1, 2026</div><h1>早上好，今天也向目标推进一点。</h1><p>把注意力放在下一步，进度自然会发生。</p></div><button className="primary-btn" onClick={() => setShowProjectModal(true)}><Plus size={17}/> 新建项目</button></div>
          <div className="metric-grid"><Metric icon={<FolderKanban/>} label="进行中的项目" value={projects.filter(p => p.status === 'active').length.toString()} hint="持续推进中" tone="violet"/><Metric icon={<CheckCircle2/>} label="已完成任务" value={totals.done.toString()} hint={`共 ${totals.tasks} 项任务`} tone="green"/><Metric icon={<Target/>} label="整体完成率" value={`${totals.tasks ? Math.round(totals.done/totals.tasks*100) : 0}%`} hint="所有项目汇总" tone="blue"/><Metric icon={<Clock3/>} label="待处理任务" value={projects.flatMap(allTasks).filter(t=>t.status==='todo'||t.status==='doing').length.toString()} hint="保持节奏，逐步完成" tone="amber"/></div>
          <div className="section-heading"><div><h2>我的项目</h2><p>持续关注的重要目标</p></div><button className="text-btn" onClick={() => setPage('projects')}>查看全部 <ArrowRight size={15}/></button></div>
          <div className="project-grid">{projects.slice(0,3).map(p => <ProjectCard key={p.id} project={p} onClick={() => {setActiveProjectId(p.id);setPage('projects')}} onDuplicate={() => duplicateDemo(p)}/>)}</div>
          <div className="home-lower"><section className="panel today-panel"><div className="panel-heading"><div><h3>需要关注</h3><p>逾期或今天到期的任务</p></div><span className="small-count">{todayTasks.length} 项</span></div>{todayTasks.length ? todayTasks.map(x => <TaskLine key={x.t.id} {...x} today={today} onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}} onDone={() => patchTask(x.p.id,x.s.id,x.t.id,t=>applyTaskStatus(t,'done'))}/>) : <EmptyState icon={<CheckCircle2/>} title="今天没有紧急任务" desc="可以利用这段时间推进重要项目。"/>}</section>
            <section className="panel next-panel"><div className="panel-heading"><div><h3>接下来要做</h3><p>按截止日期排列</p></div><CalendarDays size={18} className="muted-icon"/></div>{upcoming.length ? upcoming.map(x => <TaskLine key={x.t.id} {...x} today={today} compact onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}}/> ) : <EmptyState icon={<Sparkles/>} title="计划很清爽" desc="给项目添加截止日期，安排下一步。"/>}</section></div>
        </>}
        {page === 'projects' && <>
          {!activeProject ? <EmptyState icon={<FolderKanban/>} title="还没有项目" desc="创建一个项目，把大目标拆成可以执行的小步骤。" action={<button className="primary-btn" onClick={()=>setShowProjectModal(true)}><Plus size={16}/> 新建项目</button>}/> : <>
            <div className="project-page-title"><button className="back-link" onClick={()=>setPage('home')}><ArrowLeft size={16}/> 总览</button><div className="project-title-row"><div><div className="eyebrow">{activeProject.category} · 项目详情</div><h1>{activeProject.title}</h1><p>{activeProject.description}</p></div><div className="title-actions"><button className="secondary-btn" onClick={()=>setEditingProject(activeProject)}><Pencil size={15}/> 编辑项目</button><button className="primary-btn" onClick={()=>addStage(activeProject.id)}><Plus size={16}/> 添加阶段</button></div></div></div>
            <div className="project-overview panel"><div className="overview-main"><div className="overview-top"><div><span className="muted-label">项目整体进度</span><div className="big-progress">{progress(activeProject)}<small>%</small></div></div><div className="overview-dates"><div><span>开始日期</span><b>{fmt(activeProject.startDate)}</b></div><div><span>预计完成</span><b>{fmt(activeProject.endDate)}</b></div></div></div><Progress value={progress(activeProject)} color={activeProject.color}/><div className="progress-foot"><span>{doneCount(activeProject)} / {allTasks(activeProject).length} 个任务已完成</span><span>{activeProject.stages.length} 个阶段</span></div></div><div className="overview-next"><div className="next-icon"><Zap size={19}/></div><span>当前项目</span><b>{activeProject.stages.find(s=>s.tasks.some(t=>t.status==='doing'))?.title || '准备开始'}</b><small>建议从进行中的任务继续</small></div></div>
            <div className="section-heading stage-heading"><div><h2>项目路线图</h2><p>按阶段拆解目标，逐步推进</p></div><span className="muted-label">{activeProject.stages.length} 个阶段</span></div>
            <div className="stage-list">{activeProject.stages.map((stage,index)=><StageBlock key={stage.id} stage={stage} index={index} project={activeProject} expanded={expandedStages.includes(stage.id)} onToggle={()=>toggleStage(stage.id)} onAddTask={()=>setShowTaskModal({stageId:stage.id})} onEditStage={()=>renameStage(activeProject.id,stage)} onDeleteStage={()=>removeStage(activeProject.id,stage.id)} onOpenTask={t=>setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:t.id})} onEditTask={t=>setShowTaskModal({stageId:stage.id,task:t})} onDeleteTask={t=>deleteTask(activeProject.id,stage.id,t.id)} onStatus={(t,status)=>patchTask(activeProject.id,stage.id,t.id,x=>applyTaskStatus(x,status))}/>)}</div>
            <div className="project-footer-actions"><button className="secondary-btn" onClick={()=>duplicateDemo(activeProject)}><Copy size={15}/> 复制项目</button><button className="danger-text" onClick={()=>{if(window.confirm('确定删除整个项目及其任务吗？')){updateProjects(prev=>prev.filter(p=>p.id!==activeProject.id));setActiveProjectId(projects.find(p=>p.id!==activeProject.id)?.id||'');setPage('home')}}}><Trash2 size={15}/> 删除项目</button></div>
          </>}
          <div className="all-projects-strip"><div className="section-heading"><div><h2>切换项目</h2><p>你的其他规划</p></div><button className="primary-btn small" onClick={()=>setShowProjectModal(true)}><Plus size={15}/> 新建</button></div><div className="project-switcher">{projects.map(p=><button key={p.id} className={`switch-chip ${activeProjectId===p.id?'active':''}`} onClick={()=>setActiveProjectId(p.id)}><span style={{background:p.color}}/>{p.title}</button>)}</div></div>
        </>}
        {page === 'calendar' && <CalendarPage projects={projects} today={today} onOpen={(p,s,t)=>{setActiveProjectId(p.id);setSelectedTask({projectId:p.id,stageId:s.id,taskId:t.id})}}/>}
        {page === 'stats' && <StatsPage projects={projects} totals={totals} onExport={exportData} onImport={importData} onReset={resetDemo} userEmail={userEmail} onLogin={()=>setAuthOpen(true)}/>}
      </div>
      <footer className="footer"><span>PlanFlow · 把计划变成进度</span><span>{supabase ? (userEmail ? '云端数据空间' : '尚未登录') : '本地体验版'} · v1.0</span></footer>
    </main>

    {selected && <TaskDrawer project={selected.project} stage={selected.stage} task={selected.task} onClose={()=>setSelectedTask(null)} onToggleSubtask={id=>toggleSubtask(selected.project.id,selected.stage.id,selected.task.id,id)} onStatus={status=>patchTask(selected.project.id,selected.stage.id,selected.task.id,t=>applyTaskStatus(t,status))} onAddNote={addNote} onAddSubtask={addSubtask} onEdit={()=>{setShowTaskModal({stageId:selected.stage.id,task:selected.task});setSelectedTask(null)}} onDelete={()=>deleteTask(selected.project.id,selected.stage.id,selected.task.id)}/>}
    {showProjectModal && <ProjectModal onClose={()=>setShowProjectModal(false)} onSubmit={createProject}/>}
    {editingProject && <ProjectModal project={editingProject} onClose={()=>setEditingProject(null)} onSubmit={saveProject}/>}
    {showTaskModal && <TaskModal task={showTaskModal.task} onClose={()=>setShowTaskModal(null)} onSubmit={saveTask}/>}
    {authOpen && <Modal title="登录 PlanFlow" onClose={()=>setAuthOpen(false)}><form className="form-stack" onSubmit={signIn}><p className="form-hint">使用 Supabase 账号在不同设备间同步你的项目。</p><label>邮箱<input type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} required placeholder="name@example.com"/></label><label>密码<input type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)} required minLength={6} placeholder="至少 6 位"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={signUp}>注册账号</button><button className="primary-btn" type="submit"><LogIn size={15}/> 登录</button></div></form></Modal>}
    {conflict && conflictOpen && <Modal title="检测到同步冲突" onClose={dismissConflict}><div className="form-stack"><p className="form-hint">云端已有数据，本地也存在未同步的数据。请选择保留哪一份；继续前会自动备份将被放弃的数据。</p><div className="criteria-box">云端：{projectStats(conflict.remote).projects} 个项目 · {projectStats(conflict.remote).stages} 个阶段 · {projectStats(conflict.remote).tasks} 个任务<br/>本地：{projectStats(projects).projects} 个项目 · {projectStats(projects).stages} 个阶段 · {projectStats(projects).tasks} 个任务（本地未同步数据）</div>{conflictConfirm ? <><div className="conflict-warning">使用云端数据将丢弃本地未保存的修改，且无法从本地恢复。确定继续吗？</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(false)}>取消</button><button type="button" className="danger-btn" onClick={resolveUseCloud}>确认使用云端数据（丢弃本地修改）</button></div></> : <div className="modal-actions"><button type="button" className="secondary-btn" onClick={dismissConflict}>稍后处理</button><button type="button" className="secondary-btn" onClick={()=>setConflictConfirm(true)}>使用云端数据</button><button type="button" className="primary-btn" onClick={resolveKeepLocal}>保留本地修改</button></div>}</div></Modal>}
    {pendingImport && <Modal title="确认导入数据" onClose={cancelImport}><div className="form-stack"><p className="form-hint">导入将覆盖当前全部项目和任务。确认前会自动备份当前数据；任一备份失败都会取消导入。</p><div className="criteria-box">将导入：{pendingImport.stats.projects} 个项目 · {pendingImport.stats.stages} 个阶段 · {pendingImport.stats.tasks} 个任务</div>{pendingImport.report.changed && <div className="conflict-warning">数据校验：补全 {pendingImport.report.repaired} 处，忽略 {pendingImport.report.dropped} 条无效条目。原始文件建议保留。</div>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={cancelImport}>取消</button><button type="button" className="primary-btn" onClick={confirmImport}><Check size={15}/> 确认导入</button></div></div></Modal>}
    {toast && <div className="toast"><CheckCircle2 size={17}/>{toast}</div>}
  </div>
}

function NavButton({icon,label,active,collapsed,onClick,count}:{icon:React.ReactNode;label:string;active?:boolean;collapsed?:boolean;onClick:()=>void;count?:number}) { return <button className={`nav-item ${active?'active':''}`} onClick={onClick} title={collapsed?label:undefined}>{icon}{!collapsed&&<><span>{label}</span>{count!==undefined&&<small>{count}</small>}</>}</button> }
function Metric({icon,label,value,hint,tone}:{icon:React.ReactNode;label:string;value:string;hint:string;tone:string}) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div></div> }
function Progress({value,color}:{value:number;color?:string}) { return <div className="progress-track"><div className="progress-fill" style={{width:`${value}%`,background:color||'var(--accent)'}}/></div> }
function ProjectCard({project,onClick,onDuplicate}:{project:Project;onClick:()=>void;onDuplicate:()=>void}) { return <div className="project-card" onClick={onClick} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onClick()}><div className="project-card-top"><div className="project-symbol" style={{background:`${project.color}18`,color:project.color}}><FolderKanban size={19}/></div><button className="icon-btn tiny" onClick={e=>{e.stopPropagation();onDuplicate()}} title="复制项目"><MoreHorizontal size={18}/></button></div><div className="project-card-title">{project.title}</div><p>{project.description}</p><div className="project-card-progress"><div><span>完成进度</span><b>{progress(project)}%</b></div><Progress value={progress(project)} color={project.color}/></div><div className="project-card-foot"><span><CheckCircle2 size={14}/>{doneCount(project)}/{allTasks(project).length} 任务</span><span><CalendarDays size={14}/>{fmt(project.endDate)}</span></div></div> }
function TaskLine({p,s,t,today,onOpen,onDone,compact}:{p:Project;s:Stage;t:Task;today:string;onOpen:()=>void;onDone?:()=>void;compact?:boolean}) { return <div className="task-line"><button className={`task-check ${t.status==='done'?'checked':''}`} onClick={e=>{e.stopPropagation();onDone?.()}} disabled={!onDone} title={onDone?'标记完成':'查看任务'}>{t.status==='done'?<Check size={13}/>:<Circle size={15}/>}</button><button className="task-line-main" onClick={onOpen}><b>{t.title}</b><span>{p.title} · {s.title}</span></button><div className="task-line-end">{t.dueDate&&<small className={t.dueDate<today?'overdue':''}>{fmt(t.dueDate)}</small>}<PriorityDot priority={t.priority}/></div></div> }
function PriorityDot({priority}:{priority:Priority}) { return <span className={`priority-dot ${priority}`} title={priorityLabel[priority]}/> }
function EmptyState({icon,title,desc,action}:{icon:React.ReactNode;title:string;desc:string;action?:React.ReactNode}) { return <div className="empty-state"><div className="empty-icon">{icon}</div><b>{title}</b><p>{desc}</p>{action}</div> }
function StageBlock({stage,index,project,expanded,onToggle,onAddTask,onEditStage,onDeleteStage,onOpenTask,onEditTask,onDeleteTask,onStatus}:{stage:Stage;index:number;project:Project;expanded:boolean;onToggle:()=>void;onAddTask:()=>void;onEditStage:()=>void;onDeleteStage:()=>void;onOpenTask:(t:Task)=>void;onEditTask:(t:Task)=>void;onDeleteTask:(t:Task)=>void;onStatus:(t:Task,status:Status)=>void}) {
  const [menu,setMenu]=useState(false)
  return <section className={`stage-card ${expanded?'expanded':''}`}><div className="stage-head"><button className="stage-toggle" onClick={onToggle}><div className={`stage-number ${stageProgress(stage)===100?'complete':''}`}>{stageProgress(stage)===100?<Check size={15}/>:String(index+1).padStart(2,'0')}</div><div className="stage-info"><div className="stage-title-row"><h3>{stage.title}</h3><span className="stage-count">{stage.tasks.filter(t=>t.status==='done').length}/{stage.tasks.length}</span></div><p>{stage.description}</p><div className="stage-progress-row"><Progress value={stageProgress(stage)} color={project.color}/><span>{stageProgress(stage)}%</span></div></div><ChevronDown className={`stage-chevron ${expanded?'open':''}`} size={18}/></button><div className="stage-actions"><button className="icon-btn tiny" onClick={onAddTask} title="添加任务"><Plus size={17}/></button><div className="menu-wrap"><button className="icon-btn tiny" onClick={()=>setMenu(!menu)}><MoreHorizontal size={18}/></button>{menu&&<div className="mini-menu"><button onClick={()=>{onEditStage();setMenu(false)}}><Pencil size={14}/> 重命名阶段</button><button className="danger-option" onClick={()=>{onDeleteStage();setMenu(false)}}><Trash2 size={14}/> 删除阶段</button></div>}</div></div></div>
    {expanded&&<div className="stage-body">{stage.tasks.length?stage.tasks.map(t=><div className="stage-task" key={t.id}><button className={`task-status-icon ${t.status}`} onClick={()=>onStatus(t,t.status==='done'?'doing':'done')}>{t.status==='done'?<Check size={14}/>:t.status==='doing'?<Play size={13}/>:<Circle size={14}/>}</button><button className="stage-task-main" onClick={()=>onOpenTask(t)}><b className={t.status==='done'?'strike':''}>{t.title}</b><span>{t.description||'点击查看任务详情和执行要求'}</span><div className="task-meta"><span className={`status-pill ${t.status}`}>{statusLabel[t.status]}</span><span><CalendarDays size={12}/>{fmt(t.dueDate)}</span><span><ListTodo size={12}/>{t.subtasks.filter(x=>x.done).length}/{t.subtasks.length} 子任务</span></div></button><div className="task-actions"><button className="icon-btn tiny" onClick={()=>onEditTask(t)} title="编辑"><Pencil size={14}/></button><button className="icon-btn tiny" onClick={()=>onDeleteTask(t)} title="删除"><Trash2 size={14}/></button><button className="icon-btn tiny open-task" onClick={()=>onOpenTask(t)}><ChevronRight size={17}/></button></div></div>):<div className="stage-empty">这个阶段还没有任务。<button className="text-btn" onClick={onAddTask}>添加第一个任务 <Plus size={14}/></button></div>}<button className="add-task-row" onClick={onAddTask}><Plus size={15}/> 添加任务</button></div>}
  </section>
}
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}) { return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><div className="modal"><div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={19}/></button></div>{children}</div></div> }
function ProjectModal({project,onClose,onSubmit}:{project?:Project;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={project?'编辑项目':'创建新项目'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>项目名称<input name="title" required defaultValue={project?.title} placeholder="例如：本科毕业设计"/></label><label>项目简介<textarea name="description" rows={3} defaultValue={project?.description} placeholder="描述这个项目要达成什么目标"/></label><div className="form-two"><label>项目分类<input name="category" defaultValue={project?.category||'个人项目'} placeholder="学习 / 工作 / 生活"/></label><label>优先级<select name="priority" defaultValue={project?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label></div><div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={project?.startDate||localDateString()}/></label><label>预计结束<input name="endDate" type="date" defaultValue={project?.endDate}/></label></div>{!project&&<label>主题颜色<input name="color" type="color" defaultValue="#6d75df"/></label>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {project?'保存修改':'创建项目'}</button></div></form></Modal> }
function TaskModal({task,onClose,onSubmit}:{task?:Task;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={task?'编辑任务':'添加任务'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>任务名称<input name="title" required defaultValue={task?.title} placeholder="例如：整理实验数据"/></label><label>任务描述<textarea name="description" rows={2} defaultValue={task?.description} placeholder="这项任务需要完成什么？"/></label><div className="form-two"><label>优先级<select name="priority" defaultValue={task?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label><label>任务状态<select name="status" defaultValue={task?.status||'todo'}><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></select></label></div><div className="form-two"><label>截止日期<input name="dueDate" type="date" defaultValue={task?.dueDate}/></label><label>预计耗时（小时）<input name="hours" type="number" min="0" step="0.5" defaultValue={task?.estimatedHours||2}/></label></div><label>执行步骤 <small>每行一项</small><textarea name="steps" rows={4} defaultValue={task?.steps.join('\n')} placeholder={'确认数据来源\n整理文件目录\n检查结果'}/></label><label>注意事项 <small>每行一项</small><textarea name="cautions" rows={3} defaultValue={task?.cautions.join('\n')} placeholder={'保留原始文件\n记录使用的参数'}/></label><label>完成标准<textarea name="criteria" rows={2} defaultValue={task?.completionCriteria} placeholder="怎样才算真正完成？"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> 保存任务</button></div></form></Modal> }
function TaskDrawer({project,stage,task,onClose,onToggleSubtask,onStatus,onAddNote,onAddSubtask,onEdit,onDelete}:{project:Project;stage:Stage;task:Task;onClose:()=>void;onToggleSubtask:(id:string)=>void;onStatus:(s:Status)=>void;onAddNote:()=>void;onAddSubtask:(title:string)=>void;onEdit:()=>void;onDelete:()=>void}) {
  const completed=task.subtasks.filter(s=>s.done).length
  return <div className="drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><aside className="task-drawer"><div className="drawer-top"><div className="drawer-breadcrumb">{project.title} <ChevronRight size={13}/> {stage.title}</div><div className="drawer-tools"><button className="icon-btn" onClick={onEdit}><Pencil size={16}/></button><button className="icon-btn" onClick={onDelete}><Trash2 size={16}/></button><button className="icon-btn" onClick={onClose}><X size={19}/></button></div></div><div className="drawer-content"><div className="drawer-label">任务工作台</div><h2>{task.title}</h2><p className="drawer-desc">{task.description||'暂无任务描述'}</p><div className="drawer-tags"><span className={`status-pill ${task.status}`}>{statusLabel[task.status]}</span><span className={`priority-label ${task.priority}`}><Flag size={12}/>{priorityLabel[task.priority]}</span>{task.dueDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.dueDate)} 截止</span>}</div><div className="drawer-progress"><div><b>执行进度</b><span>{completed}/{task.subtasks.length} 项子任务</span></div><Progress value={task.subtasks.length?completed/task.subtasks.length*100:task.status==='done'?100:0}/></div>
      <section className="detail-section"><div className="detail-heading"><h3><ListTodo size={17}/> 执行清单</h3><span>{completed}/{task.subtasks.length}</span></div>{task.subtasks.length?task.subtasks.map(s=><label className={`check-row ${s.done?'is-done':''}`} key={s.id}><input type="checkbox" checked={s.done} onChange={()=>onToggleSubtask(s.id)}/><span className="custom-check"><Check size={12}/></span><span>{s.title}</span></label>):<p className="muted-paragraph">还没有子任务，可以在下面添加具体执行项。</p>}<form className="add-subtask-form" onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('subtask') as HTMLInputElement;if(input.value.trim()){onAddSubtask(input.value);input.value=''}}}><input name="subtask" placeholder="添加一个子任务…"/><button className="secondary-btn small" type="submit"><Plus size={13}/> 添加</button></form></section>
      {task.steps.length>0&&<section className="detail-section"><div className="detail-heading"><h3><Play size={17}/> 具体执行步骤</h3></div><ol className="step-list">{task.steps.map((s,i)=><li key={i}><span>{i+1}</span>{s}</li>)}</ol></section>}
      {task.cautions.length>0&&<section className="detail-section caution-section"><div className="detail-heading"><h3><CircleHelp size={17}/> 注意事项</h3></div><ul className="caution-list">{task.cautions.map((s,i)=><li key={i}>{s}</li>)}</ul></section>}
      {task.completionCriteria&&<section className="detail-section"><div className="detail-heading"><h3><Target size={17}/> 完成标准</h3></div><div className="criteria-box">{task.completionCriteria}</div></section>}
      {task.resources.length>0&&<section className="detail-section"><div className="detail-heading"><h3><BookOpen size={17}/> 参考资料</h3></div>{task.resources.map(r=><a className="resource-link" href={r.url} target="_blank" rel="noreferrer" key={r.id}><LinkIcon size={14}/>{r.title}</a>)}</section>}
      <section className="detail-section"><div className="detail-heading"><h3><Activity size={17}/> 执行记录</h3><span>{task.notes.length} 条</span></div><div className="note-editor"><textarea id="note-input" rows={3} placeholder="记录今天推进了什么、遇到什么问题……"/><button className="primary-btn small" onClick={onAddNote}>添加记录</button></div>{task.notes.map(n=><div className="note-item" key={n.id}><span>{fmt(n.date)}</span><p>{n.content}</p></div>)}</section>
      </div><div className="drawer-bottom"><button className="secondary-btn" onClick={()=>onStatus(task.status==='paused'?'doing':'paused')}>{task.status==='paused'?<Play size={15}/>:<Pause size={15}/>} {task.status==='paused'?'继续任务':'暂停任务'}</button><button className="primary-btn" onClick={()=>onStatus(task.status==='done'?'doing':'done')}>{task.status==='done'?<RefreshCw size={15}/>:<Check size={15}/>} {task.status==='done'?'重新打开':'标记完成'}</button></div></aside></div>
}
function CalendarPage({projects,today,onOpen}:{projects:Project[];today:string;onOpen:(p:Project,s:Stage,t:Task)=>void}) { const items=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t})))).filter(x=>x.t.dueDate).sort((a,b)=>a.t.dueDate.localeCompare(b.t.dueDate)); const [month,setMonth]=useState(new Date()); const first=new Date(month.getFullYear(),month.getMonth(),1); const offset=(first.getDay()+6)%7; const days=new Date(month.getFullYear(),month.getMonth()+1,0).getDate(); return <><div className="page-heading"><div><div className="eyebrow">PLAN YOUR TIME</div><h1>日历</h1><p>按截止日期查看各个项目的任务安排。</p></div></div><section className="panel calendar-panel"><div className="calendar-head"><button className="icon-btn" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ArrowLeft size={17}/></button><h2>{month.getFullYear()}年{month.getMonth()+1}月</h2><button className="icon-btn" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ArrowRight size={17}/></button><button className="text-btn" onClick={()=>setMonth(new Date())}>今天</button></div><div className="calendar-grid">{['一','二','三','四','五','六','日'].map(d=><div className="calendar-weekday" key={d}>周{d}</div>)}{Array.from({length:offset},(_,i)=><div className="calendar-cell blank" key={`b${i}`}/>)}{Array.from({length:days},(_,i)=>{const date=`${month.getFullYear()}-${String(month.getMonth()+1).padStart(2,'0')}-${String(i+1).padStart(2,'0')}`;const dayItems=items.filter(x=>x.t.dueDate===date);return <div className={`calendar-cell ${date===today?'today':''}`} key={date}><span className="calendar-day">{i+1}</span>{dayItems.slice(0,2).map(x=><button key={x.t.id} className={`calendar-event ${x.t.status}`} onClick={()=>onOpen(x.p,x.s,x.t)} title={x.t.title}>{x.t.title}</button>)}{dayItems.length>2&&<small>+{dayItems.length-2} 项</small>}</div>})}</div></section><section className="panel agenda-panel"><div className="panel-heading"><div><h3>有截止日期的任务</h3><p>按时间顺序排列</p></div></div>{items.slice(0,12).map(x=><TaskLine key={x.t.id} {...x} today={today} onOpen={()=>onOpen(x.p,x.s,x.t)}/>)}</section></> }
function StatsPage({projects,totals,onExport,onImport,onReset,userEmail,onLogin}:{projects:Project[];totals:{tasks:number;done:number};onExport:()=>void;onImport:(e:React.ChangeEvent<HTMLInputElement>)=>void;onReset:()=>void;userEmail:string|null;onLogin:()=>void}) { const pct=totals.tasks?Math.round(totals.done/totals.tasks*100):0; return <><div className="page-heading"><div><div className="eyebrow">YOUR PROGRESS</div><h1>复盘与设置</h1><p>回顾当前规划进度，并管理你的数据。</p></div></div><div className="stats-grid"><div className="panel stat-large"><span>所有项目任务完成率</span><b>{pct}%</b><Progress value={pct}/><small>已完成 {totals.done} 项 / 共 {totals.tasks} 项</small></div><div className="panel stat-large"><span>项目数量</span><b>{projects.length}</b><small>包含示例项目和你创建的项目</small></div></div><section className="panel stats-projects"><div className="panel-heading"><div><h3>项目进度</h3><p>每个项目的当前完成情况</p></div></div>{projects.map(p=><div className="stat-project-row" key={p.id}><div><b>{p.title}</b><small>{doneCount(p)} / {allTasks(p).length} 个任务</small></div><Progress value={progress(p)} color={p.color}/><strong>{progress(p)}%</strong></div>)}</section><section className="panel settings-panel"><div className="panel-heading"><div><h3>数据与账号</h3><p>管理数据备份和云端同步</p></div></div><div className="setting-row"><div className="setting-icon"><Cloud size={18}/></div><div><b>云端同步</b><small>{userEmail?`当前账号：${userEmail}`:'当前使用本地模式。配置 Supabase 并登录后可开启多端同步。'}</small></div>{userEmail?<span className="status-pill done">已连接</span>:<button className="secondary-btn small" onClick={onLogin}>登录账号</button>}</div><div className="setting-row"><div className="setting-icon"><Download size={18}/></div><div><b>导出数据备份</b><small>将项目、阶段、任务和执行记录导出为 JSON 文件。</small></div><button className="secondary-btn small" onClick={onExport}>导出 JSON</button></div><div className="setting-row"><div className="setting-icon"><Archive size={18}/></div><div><b>导入数据备份</b><small>从之前导出的 PlanFlow JSON 文件恢复数据。</small></div><label className="secondary-btn small file-button">选择文件<input type="file" accept="application/json,.json" onChange={onImport}/></label></div><div className="setting-row"><div className="setting-icon"><RefreshCw size={18}/></div><div><b>恢复示例数据</b><small>重新载入内置毕业设计和学习计划示例。当前修改将被覆盖。</small></div><button className="secondary-btn small" onClick={onReset}>恢复示例</button></div></section></> }
export default App
