import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Archive, ArrowLeft, ChevronDown, ChevronLeft, ChevronRight,
  Clock3, Download, HardDrive, RotateCcw, Search, ShieldAlert, Trash2,
} from 'lucide-react'
import type { CheckinRecord, FocusSession, PlanMeta, Project, TimeEntry } from '../types'
import { localDateString } from '../date'
import { allTasks } from '../lib/plan'
import { formatDuration } from '../lib/meta'
import {
  analyzeLocalStorage, analyzeProjects, describeStorageEntry, formatBytes, formatInt, utf8Bytes,
} from '../lib/storageStats'
import type { LocalStorageStats } from '../lib/storageStats'
import { previewCleanup } from '../lib/dataCleanup'
import type { CleanupKind, CleanupPreview, CleanupRequest, CleanupResult } from '../lib/dataCleanup'
import { parseStoredProjects, type RestoreOutcome } from '../lib/restoreCopy'
import { getStorage } from '../storage'
import { Modal } from './common'

export interface DeleteOutcome {
  ok: boolean
  error?: string
  cloud?: 'local' | 'pending'
  beforeBytes?: number
  afterBytes?: number
}

export interface DataManagementPageProps {
  projects: Project[]
  planMeta: PlanMeta
  protectedKeys: Record<string, string>
  userEmail: string | null
  cloudSession: boolean
  offline: boolean
  syncLabel: string
  pending: boolean
  onBack: () => void
  onRestoreProject: (project: Project) => void
  onPermanentDeleteProject: (project: Project) => DeleteOutcome
  onCleanup: (request: CleanupRequest) => CleanupResult
  onExportJson: (value: unknown, filename: string) => boolean
  onExportStorageKey: (key: string) => boolean
  onDeleteStorageKey: (key: string) => { ok: boolean; error?: string }
  onRestoreStorageKey: (key: string) => RestoreOutcome
}

const PAGE_SIZE = 10
const ARCHIVE_PAGE_SIZE = 8
const kindLabels: Record<CleanupKind, string> = {
  timeEntries: '计时记录',
  focusSessions: '专注记录',
  checkinRecords: '打卡记录',
}

type ExportState = 'idle' | 'success' | 'failed'

function formatTime(value: string | null): string {
  if (!value) return '未知'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

const round = (value: number) => Math.round(value * 1000) / 1000

function localDateOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 10)
  return localDateString(date)
}

function projectBytes(project: Project): number {
  return utf8Bytes(JSON.stringify(project))
}

function copyProjectIds(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { projects?: unknown }).projects)
        ? (parsed as { projects: unknown[] }).projects
        : []
    return list.map(item => item && typeof item === 'object' ? String((item as { id?: unknown }).id ?? '') : '').filter(id => id && id !== '__planflow_meta__')
  } catch {
    return []
  }
}

function relatedCounts(project: Project, meta: PlanMeta) {
  const taskIds = new Set(project.stages.flatMap(stage => stage.tasks.map(task => task.id)))
  return {
    timeEntries: meta.timeEntries.filter(entry => taskIds.has(entry.taskId)).length,
    focusSessions: meta.focusSessions.filter(session => session.taskId && taskIds.has(session.taskId)).length,
    reviews: meta.reviews.filter(review => review.projectId === project.id).length,
  }
}

interface HistoryItem {
  id: string
  kind: CleanupKind
  date: string
  title: string
  projectId: string
  projectTitle: string
  taskId: string
  detail: string
  bytes: number
}

function Pager({ page, pageCount, total, onPage }: { page: number; pageCount: number; total: number; onPage: (page: number) => void }) {
  return <div className="data-pagination">
    <span>共 {formatInt(total)} 条 · 第 {page}/{pageCount} 页</span>
    <button type="button" className="secondary-btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={13}/> 上一页</button>
    <button type="button" className="secondary-btn small" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>下一页 <ChevronRight size={13}/></button>
  </div>
}

function ExportChoice({ state, onExport }: { state: ExportState; onExport: () => void }) {
  return <div className="data-export-row">
    <div><b>导出备份（可选）</b><small>不会自动下载；不导出也可以继续删除。</small></div>
    <button type="button" className="secondary-btn small" onClick={onExport}><Download size={13}/> {state === 'success' ? '再次导出' : '导出备份'}</button>
    {state === 'success' && <span className="data-export-ok">已触发导出，请确认文件已保存</span>}
    {state === 'failed' && <span className="data-export-fail">导出失败</span>}
  </div>
}

function DeleteProjectModal({ project, related, onClose, onConfirm, onExport }: {
  project: Project
  related: { timeEntries: number; focusSessions: number; reviews: number }
  onClose: () => void
  onConfirm: () => DeleteOutcome
  onExport: () => boolean
}) {
  const [exportState, setExportState] = useState<ExportState>('idle')
  const [skipBackup, setSkipBackup] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DeleteOutcome | null>(null)
  const cancelledRef = useRef(false)
  useEffect(() => () => { cancelledRef.current = true }, [])
  const blocked = exportState === 'failed' && !skipBackup
  const tasks = allTasks(project).length
  function handleClose() {
    cancelledRef.current = true
    onClose()
  }
  function runDelete() {
    cancelledRef.current = false
    setBusy(true)
    window.setTimeout(() => {
      if (cancelledRef.current) { setBusy(false); return }
      const outcome = onConfirm()
      setBusy(false)
      if (outcome.ok) { cancelledRef.current = true; onClose() }
      else setResult(outcome)
    }, 0)
  }
  return <Modal title="永久删除归档项目" onClose={handleClose}>
    <div className="form-stack">
      <div className="cleanup-warning"><AlertTriangle size={17}/><div><b>{project.title}</b><small>{project.stages.length} 个阶段 · {tasks} 个任务 · {formatBytes(projectBytes(project))}</small></div></div>
      <p className="storage-note">关联历史会保留：{related.timeEntries} 条计时、{related.focusSessions} 条专注、{related.reviews} 条复盘。项目树和 tombstone 会同步到云端。</p>
      <ExportChoice state={exportState} onExport={() => { const ok = onExport(); setExportState(ok ? 'success' : 'failed') }}/>
      {blocked && <div className="data-export-retry"><span>导出失败，已停止继续删除。</span><button type="button" className="text-btn small" onClick={() => setSkipBackup(true)}>不导出备份，继续删除</button></div>}
      <label className="check-row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span className="custom-check"/><span>{exportState === 'success' ? '我已确认备份已导出，理解删除不可恢复' : '我未导出备份，理解删除不可恢复'}</span></label>
      <div className="modal-actions">
        <button type="button" className="secondary-btn" onClick={handleClose}>取消</button>
        {!result ? <button type="button" className="danger-btn" disabled={!confirmed || busy || blocked} onClick={runDelete}><Trash2 size={14}/> {busy ? '正在删除…' : '永久删除'}</button> : <>
          {!result.ok && <button type="button" className="secondary-btn" onClick={() => { setResult(null); runDelete() }}>重试删除</button>}
          <button type="button" className="primary-btn" onClick={handleClose}>完成</button>
        </>}
      </div>
      {result && <div className={`data-result ${result.ok ? 'ok' : 'failed'}`} data-project-delete-result>
        <b>{result.ok ? '归档项目已永久删除' : '删除未执行'}</b>
        <small>{result.ok ? (result.cloud === 'pending' ? '本地已删除，云端同步中' : '本地已删除并保存') : result.error || '原始数据未改变'}</small>
      </div>}
    </div>
  </Modal>
}

function CleanupModal({ kind, preview, recordIds, onClose, onConfirm, onExport }: {
  kind: CleanupKind
  preview: CleanupPreview
  recordIds: string[]
  onClose: (result: CleanupResult | null) => void
  onConfirm: (request: CleanupRequest) => CleanupResult
  onExport: (request: CleanupRequest, preview: CleanupPreview) => boolean
}) {
  const request: CleanupRequest = { kind, start: '0000-01-01', end: '9999-12-31', recordIds, expectedRecordIds: recordIds }
  const [exportState, setExportState] = useState<ExportState>('idle')
  const [skipBackup, setSkipBackup] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CleanupResult | null>(null)
  const cancelledRef = useRef(false)
  useEffect(() => () => { cancelledRef.current = true }, [])
  const blocked = exportState === 'failed' && !skipBackup
  function handleClose() {
    cancelledRef.current = true
    onClose(result)
  }
  function runDelete() {
    cancelledRef.current = false
    setBusy(true)
    window.setTimeout(() => {
      if (cancelledRef.current) { setBusy(false); return }
      const outcome = onConfirm(request)
      setBusy(false)
      if (outcome.ok) { cancelledRef.current = true; onClose(outcome) }
      else setResult(outcome)
    }, 0)
  }
  return <Modal title={`清理${kindLabels[kind]}`} onClose={handleClose}>
    <div className="form-stack">
      <div className="cleanup-warning"><AlertTriangle size={17}/><div><b>{formatInt(preview.count)} 条记录</b><small>{formatBytes(preview.bytes)} · {preview.summaryCount} 条汇总 · 不可恢复</small></div></div>
      <div className="data-impact-grid">
        <div><span>涉及项目</span><b>{preview.affectedProjects.length}</b></div>
        <div><span>涉及任务</span><b>{preview.affectedTasks.length}</b></div>
        {kind === 'timeEntries' ? <div><span>删除工时</span><b>{preview.hours.toFixed(2)}h</b></div> : null}
        {kind === 'focusSessions' ? <div><span>专注时长</span><b>{preview.minutes} 分钟</b></div> : null}
        {kind === 'checkinRecords' ? <div><span>打卡天数</span><b>{preview.checkinDays} 天</b></div> : null}
      </div>
      <p className="storage-note">{kind === 'timeEntries' ? '删除前会先写入工时汇总并调整任务工时，历史总工时保持不变。' : kind === 'checkinRecords' ? '删除前会先写入月度打卡摘要，历史次数和天数保持不变。' : '专注记录删除后不可恢复。'}</p>
      <ExportChoice state={exportState} onExport={() => { const ok = onExport(request, preview); setExportState(ok ? 'success' : 'failed') }}/>
      {blocked && <div className="data-export-retry"><span>导出失败，已停止继续删除。</span><button type="button" className="text-btn small" onClick={() => setSkipBackup(true)}>不导出备份，继续删除</button></div>}
      <label className="check-row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span className="custom-check"/><span>{exportState === 'success' ? '我已确认备份已导出，理解删除不可恢复' : '我未导出备份，理解删除不可恢复'}</span></label>
      <div className="modal-actions">
        <button type="button" className="secondary-btn" onClick={handleClose}>取消</button>
        {!result ? <button type="button" className="danger-btn" disabled={!confirmed || busy || blocked} onClick={runDelete}><Trash2 size={14}/> {busy ? '正在删除…' : '确认删除'}</button> : <>
          {!result.ok && <button type="button" className="secondary-btn" onClick={() => { setResult(null); runDelete() }}>重试删除</button>}
          <button type="button" className="primary-btn" onClick={handleClose}>完成</button>
        </>}
      </div>
      {result && <div className={`data-result ${result.ok ? 'ok' : 'failed'}`} data-cleanup-result>
        <b>{result.ok ? `已删除 ${result.deletedCount} 条记录` : '清理未执行'}</b>
        <small>{result.ok ? `汇总 ${result.summaryCount} 条 · 字节 ${formatBytes(result.beforeBytes)} → ${formatBytes(result.afterBytes)} · ${result.cloud === 'pending' ? '云端同步中' : '本地已保存'}` : result.error || '原始数据未改变'}</small>
      </div>}
    </div>
  </Modal>
}

function CopyDeleteModal({ storageKey, summary, onClose, onConfirm, onExport }: {
  storageKey: string
  summary: string
  onClose: () => void
  onConfirm: () => { ok: boolean; error?: string }
  onExport: () => boolean
}) {
  const [exportState, setExportState] = useState<ExportState>('idle')
  const [skipBackup, setSkipBackup] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; error?: string } | null>(null)
  const cancelledRef = useRef(false)
  useEffect(() => () => { cancelledRef.current = true }, [])
  const blocked = exportState === 'failed' && !skipBackup
  function handleClose() {
    cancelledRef.current = true
    onClose()
  }
  function runDelete() {
    cancelledRef.current = false
    setBusy(true)
    window.setTimeout(() => {
      if (cancelledRef.current) { setBusy(false); return }
      const outcome = onConfirm()
      setBusy(false)
      if (outcome.ok) { cancelledRef.current = true; onClose() }
      else setResult(outcome)
    }, 0)
  }
  return <Modal title="永久删除本地副本" onClose={handleClose}>
    <div className="form-stack">
      <div className="cleanup-warning"><AlertTriangle size={17}/><div><b>{storageKey}</b><small>{summary}</small></div></div>
      <ExportChoice state={exportState} onExport={() => { const ok = onExport(); setExportState(ok ? 'success' : 'failed') }}/>
      {blocked && <div className="data-export-retry"><span>导出失败，已停止继续删除。</span><button type="button" className="text-btn small" onClick={() => setSkipBackup(true)}>不导出备份，继续删除</button></div>}
      <label className="check-row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span className="custom-check"/><span>{exportState === 'success' ? '我已确认备份已导出，理解删除不可恢复' : '我未导出备份，理解删除不可恢复'}</span></label>
      <div className="modal-actions">
        <button type="button" className="secondary-btn" onClick={handleClose}>取消</button>
        {!result ? <button type="button" className="danger-btn" disabled={!confirmed || busy || blocked} onClick={runDelete}><Trash2 size={14}/> {busy ? '正在删除…' : '永久删除'}</button> : <>
          {!result.ok && <button type="button" className="secondary-btn" onClick={() => { setResult(null); runDelete() }}>重试删除</button>}
          <button type="button" className="primary-btn" onClick={handleClose}>完成</button>
        </>}
      </div>
      {result && <div className={`data-result ${result.ok ? 'ok' : 'failed'}`} data-copy-delete-result>
        <b>{result.ok ? '副本已永久删除' : '删除未执行'}</b>
        <small>{result.ok ? '已验证 localStorage key 不存在' : result.error || '原副本保持不变'}</small>
      </div>}
    </div>
  </Modal>
}

function RestoreCopyModal({ storageKey, label, candidate, currentProjects, error, onClose, onConfirm, onExport }: {
  storageKey: string
  label: string
  candidate: Project[]
  currentProjects: Project[]
  error?: string
  onClose: () => void
  onConfirm: () => RestoreOutcome
  onExport: () => boolean
}) {
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [exportState, setExportState] = useState<ExportState>('idle')
  const [result, setResult] = useState<RestoreOutcome | null>(null)
  const cancelledRef = useRef(false)
  useEffect(() => () => { cancelledRef.current = true }, [])
  function handleClose() {
    cancelledRef.current = true
    onClose()
  }
  function runRestore() {
    cancelledRef.current = false
    setBusy(true)
    window.setTimeout(() => {
      if (cancelledRef.current) { setBusy(false); return }
      const outcome = onConfirm()
      setBusy(false)
      if (outcome.ok) { cancelledRef.current = true; onClose() }
      else setResult(outcome)
    }, 0)
  }
  const currentIds = new Set(currentProjects.filter(project => !project.isSystem).map(project => project.id))
  const candidateIds = new Set(candidate.filter(project => !project.isSystem).map(project => project.id))
  const common = [...candidateIds].filter(id => currentIds.has(id)).length
  const candidateTasks = candidate.reduce((sum, project) => sum + allTasks(project).length, 0)
  return <Modal title="恢复本地副本" onClose={handleClose}>
    <div className="form-stack">
      <div className="cleanup-warning"><AlertTriangle size={17}/><div><b>{label}</b><small>{storageKey}</small></div></div>
      {error ? <p className="storage-unavailable">不可恢复：{error}</p> : <>
        <div className="data-impact-grid">
          <div><span>当前项目</span><b>{currentIds.size}</b></div>
          <div><span>副本项目</span><b>{candidateIds.size}</b></div>
          <div><span>副本任务</span><b>{candidateTasks}</b></div>
          <div><span>共同 / 副本独有</span><b>{common} / {candidateIds.size - common}</b></div>
        </div>
        <p className="storage-note">恢复会用副本项目覆盖当前项目数据；当前独有的 {currentIds.size - common} 个项目将不再出现在主数据中。删除标记只会为副本中实际存在的对象释放。</p>
        <ExportChoice state={exportState} onExport={() => setExportState(onExport() ? 'success' : 'failed')}/>
      </>}
      {!error && <label className="check-row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span className="custom-check"/><span>我理解该操作会覆盖当前数据</span></label>}
      {result && !result.ok && <p className="storage-unavailable">{result.error || '恢复失败，当前数据未改变'}</p>}
      <div className="modal-actions">
        <button type="button" className="secondary-btn" onClick={handleClose}>取消</button>
        {!result?.ok && !error && <button type="button" className="primary-btn" disabled={!confirmed || busy} onClick={runRestore}><RotateCcw size={14}/> {busy ? '正在恢复…' : result ? '重试恢复' : '确认恢复'}</button>}
      </div>
    </div>
  </Modal>
}

export function DataManagementPage({
  projects, planMeta, protectedKeys, userEmail, cloudSession, offline, syncLabel, pending,
  onBack, onRestoreProject, onPermanentDeleteProject, onCleanup, onExportJson,
  onExportStorageKey, onDeleteStorageKey, onRestoreStorageKey,
}: DataManagementPageProps) {
  const today = localDateString()
  const [tab, setTab] = useState<'archive' | 'history' | 'copies'>('archive')
  const [localStats, setLocalStats] = useState<LocalStorageStats | null>(null)

  const dataStats = useMemo(() => analyzeProjects(projects), [projects])
  const [archiveKeyword, setArchiveKeyword] = useState('')
  const [archiveSort, setArchiveSort] = useState<'title' | 'size' | 'tasks'>('title')
  const archivedTotal = useMemo(() => projects.filter(project => !project.isSystem && !project.isTemplate && project.status === 'archived').length, [projects])
  const archived = useMemo(() => {
    const term = archiveKeyword.trim().toLowerCase()
    return projects
      .filter(project => !project.isSystem && !project.isTemplate && project.status === 'archived')
      .filter(project => !term || `${project.title} ${project.description}`.toLowerCase().includes(term))
      .sort((a, b) => archiveSort === 'size' ? projectBytes(b) - projectBytes(a)
        : archiveSort === 'tasks' ? allTasks(b).length - allTasks(a).length
          : a.title.localeCompare(b.title, 'zh-CN'))
  }, [projects, archiveKeyword, archiveSort])

  const taskMeta = useMemo(() => {
    const map = new Map<string, { title: string; projectId: string; projectTitle: string }>()
    for (const project of projects) {
      if (project.isSystem) continue
      for (const stage of project.stages) {
        for (const task of stage.tasks) map.set(task.id, { title: task.title, projectId: project.id, projectTitle: project.title })
      }
    }
    return map
  }, [projects])
  const checkinTaskMeta = useMemo(() => new Map(planMeta.checkinTasks.map(task => [task.id, task.title])), [planMeta.checkinTasks])

  const [kind, setKind] = useState<CleanupKind>('timeEntries')
  const [keyword, setKeyword] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [projectFilter, setProjectFilter] = useState('')
  const [taskFilter, setTaskFilter] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [cleanupState, setCleanupState] = useState<{ kind: CleanupKind; preview: CleanupPreview; recordIds: string[] } | null>(null)

  const [archivePage, setArchivePage] = useState(1)
  const [archiveDetail, setArchiveDetail] = useState<Project | null>(null)
  const [archiveDelete, setArchiveDelete] = useState<Project | null>(null)
  useEffect(() => { setArchivePage(1) }, [archiveKeyword, archiveSort])

  const [copyFilter, setCopyFilter] = useState('all')
  const [copyKeyword, setCopyKeyword] = useState('')
  const [copyPage, setCopyPage] = useState(1)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [deleteCopyKey, setDeleteCopyKey] = useState<string | null>(null)
  const [deleteCopySummary, setDeleteCopySummary] = useState('')
  const [restoreState, setRestoreState] = useState<{ key: string; label: string; projects: Project[]; error?: string } | null>(null)

  useEffect(() => {
    setLocalStats(analyzeLocalStorage(getStorage()))
  }, [projects, tab])

  const hourlySummaries = planMeta.hourlySummaries ?? []
  const checkinSummaries = planMeta.checkinSummaries ?? []
  const summarizedHours = round(hourlySummaries.reduce((sum, item) => sum + item.seconds / 3600, 0))
  const summarizedCheckinDays = checkinSummaries.reduce((sum, item) => sum + item.checkedDays, 0)
  const summarizedCheckinCount = checkinSummaries.reduce((sum, item) => sum + item.checkedCount, 0)

  const allItems = useMemo<HistoryItem[]>(() => {
    const items: HistoryItem[] = []
    if (kind === 'timeEntries') {
      for (const entry of planMeta.timeEntries) {
        const task = taskMeta.get(entry.taskId)
        items.push({
          id: entry.id, kind, date: localDateOf(entry.startedAt),
          title: entry.taskTitle || task?.title || '已删除任务',
          projectId: entry.projectId || task?.projectId || 'deleted-project',
          projectTitle: entry.projectTitle || task?.projectTitle || '已删除项目',
          taskId: entry.taskId,
          detail: `${formatDuration(entry.seconds)} · ${localDateOf(entry.startedAt)} ${new Date(entry.startedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
          bytes: utf8Bytes(JSON.stringify(entry)),
        })
      }
    } else if (kind === 'focusSessions') {
      for (const session of planMeta.focusSessions) {
        const task = session.taskId ? taskMeta.get(session.taskId) : undefined
        items.push({
          id: session.id, kind, date: localDateOf(session.endedAt),
          title: session.taskTitle || task?.title || (session.taskId ? '已删除任务' : '未关联任务'),
          projectId: session.projectId || task?.projectId || 'unlinked',
          projectTitle: session.projectTitle || task?.projectTitle || '未关联项目',
          taskId: session.taskId || '',
          detail: `${session.minutes} 分钟 · ${session.completed ? '完成' : '跳过'}`,
          bytes: utf8Bytes(JSON.stringify(session)),
        })
      }
    } else {
      for (const record of planMeta.checkinRecords) {
        items.push({
          id: record.id, kind, date: record.date,
          title: checkinTaskMeta.get(record.taskId) || '已删除常驻任务',
          projectId: 'checkin',
          projectTitle: '常驻打卡',
          taskId: record.taskId,
          detail: new Date(record.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
          bytes: utf8Bytes(JSON.stringify(record)),
        })
      }
    }
    return items.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  }, [kind, planMeta.timeEntries, planMeta.focusSessions, planMeta.checkinRecords, taskMeta, checkinTaskMeta])

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of allItems) if (item.projectId) map.set(item.projectId, item.projectTitle)
    return [...map.entries()]
  }, [allItems])
  const taskOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of allItems) if (item.taskId) map.set(item.taskId, item.title)
    return [...map.entries()]
  }, [allItems])

  const filtered = useMemo(() => {
    const term = keyword.trim().toLowerCase()
    return allItems.filter(item => {
      if (term && !`${item.title} ${item.projectTitle} ${item.detail}`.toLowerCase().includes(term)) return false
      if (start && item.date < start) return false
      if (end && item.date > end) return false
      if (projectFilter && item.projectId !== projectFilter) return false
      if (taskFilter && item.taskId !== taskFilter) return false
      return true
    })
  }, [allItems, keyword, start, end, projectFilter, taskFilter])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const pageIds = visible.map(item => item.id)
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selected.has(id))
  const selectedItems = allItems.filter(item => selected.has(item.id))
  const selectedPreview = selectedItems.length > 0
    ? previewCleanup(projects, { kind, start: '0000-01-01', end: '9999-12-31', recordIds: selectedItems.map(item => item.id) })
    : null

  useEffect(() => {
    setPage(1)
    setSelected(new Set())
  }, [kind, keyword, start, end, projectFilter, taskFilter])

  const archivePageCount = Math.max(1, Math.ceil(archived.length / ARCHIVE_PAGE_SIZE))
  const safeArchivePage = Math.min(archivePage, archivePageCount)
  const visibleArchived = archived.slice((safeArchivePage - 1) * ARCHIVE_PAGE_SIZE, safeArchivePage * ARCHIVE_PAGE_SIZE)

  const storageSnapshot = useMemo(() => {
    const storage = getStorage()
    return (localStats?.keys ?? []).map(item => {
      const value = storage?.getItem(item.key) ?? ''
      return { ...item, value, description: describeStorageEntry(item.key, value) }
    }).sort((a, b) => b.bytes - a.bytes)
  }, [localStats])

  const copyRows = useMemo(() => {
    const term = copyKeyword.trim().toLowerCase()
    return storageSnapshot.filter(item => {
      const matches = copyFilter === 'all'
        || (copyFilter === 'other'
          ? ['other', 'legacy-reviews', 'template-draft'].includes(item.category)
          : item.category === copyFilter)
      if (!matches) return false
      if (term && !`${item.key} ${item.label} ${item.description.summary}`.toLowerCase().includes(term)) return false
      return true
    })
  }, [storageSnapshot, copyFilter, copyKeyword])
  const copyPageCount = Math.max(1, Math.ceil(copyRows.length / PAGE_SIZE))
  const safeCopyPage = Math.min(copyPage, copyPageCount)
  const visibleCopies = copyRows.slice((safeCopyPage - 1) * PAGE_SIZE, safeCopyPage * PAGE_SIZE)

  function togglePageSelection() {
    const next = new Set(selected)
    if (allPageSelected) pageIds.forEach(id => next.delete(id))
    else pageIds.forEach(id => next.add(id))
    setSelected(next)
  }

  function selectAllFiltered() {
    setSelected(new Set(filtered.map(item => item.id)))
  }

  function exportCleanup(request: CleanupRequest, preview: CleanupPreview): boolean {
    return onExportJson({
      version: 4,
      exportedAt: new Date().toISOString(),
      action: 'cleanup-selected',
      request,
      preview,
      projects,
      reviews: planMeta.reviews,
      hourlySummaries: planMeta.hourlySummaries ?? [],
      checkinSummaries: planMeta.checkinSummaries ?? [],
    }, `planflow-cleanup-${request.kind}-${request.recordIds?.length ?? 0}.json`)
  }

  function closeCleanup(result: CleanupResult | null) {
    setCleanupState(null)
    if (result?.ok) setSelected(new Set())
  }

  function refreshCopies() {
    setLocalStats(analyzeLocalStorage(getStorage()))
  }

  function confirmCopyDelete(): { ok: boolean; error?: string } {
    if (!deleteCopyKey) return { ok: false, error: '副本不存在' }
    const result = onDeleteStorageKey(deleteCopyKey)
    if (result.ok) {
      const exists = getStorage()?.getItem(deleteCopyKey) !== null
      if (!exists) refreshCopies()
      return exists ? { ok: false, error: '删除后仍能读取该 key，操作未完成' } : result
    }
    return result
  }

  function openRestore(item: { key: string; label: string }) {
    const raw = getStorage()?.getItem(item.key)
    if (typeof raw !== 'string') {
      setRestoreState({ key: item.key, label: item.label, projects: [], error: '副本不存在' })
      return
    }
    const parsed = parseStoredProjects(raw)
    setRestoreState({ key: item.key, label: item.label, projects: parsed.projects, error: parsed.error })
  }

  const statusText = cloudSession ? `云端 · ${syncLabel}` : '本地模式'
  const statusTone = offline ? 'offline' : pending ? 'pending' : 'ok'

  return <div className="data-page" data-page="data-management">
    <div className="page-heading data-page-heading">
      <div>
        <div className="eyebrow">DATA MANAGEMENT</div>
        <h1>数据管理</h1>
        <p>归档项目、历史记录和数据副本集中在这里。</p>
      </div>
      <div className="page-actions"><button type="button" className="secondary-btn" onClick={onBack}><ArrowLeft size={15}/> 返回设置</button></div>
    </div>

    <section className="data-status-grid" aria-label="数据状态">
      <div className={`data-status-card ${statusTone}`}><span>当前数据</span><b>{statusText}</b><small>{cloudSession ? (pending ? '存在待同步修改' : '没有待同步修改') : '只保存在当前浏览器'}</small></div>
      <div className="data-status-card"><span>数据总量</span><b>{formatBytes(dataStats.bytes)}</b><small>{formatInt(dataStats.projects)} 项目 · {formatInt(dataStats.tasks)} 任务</small></div>
      <div className="data-status-card"><span>localStorage</span><b>{localStats ? formatBytes(localStats.totalBytes) : '统计中…'}</b><small>{localStats ? `${formatInt(localStats.keyCount)} 个 key` : '读取中'}</small></div>
      <div className="data-status-card" data-summary-card="hours"><span>工时汇总</span><b>{summarizedHours.toFixed(2)} h</b><small>{formatInt(hourlySummaries.length)} 条月度汇总</small></div>
      <div className="data-status-card" data-summary-card="checkin"><span>打卡摘要</span><b>{formatInt(summarizedCheckinDays)} 天</b><small>{formatInt(summarizedCheckinCount)} 次 · {formatInt(checkinSummaries.length)} 条汇总</small></div>
    </section>

    <nav className="data-tabs" aria-label="数据管理分区">
      <button type="button" data-data-tab="archive" className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}><Archive size={15}/> 归档项目 <span>{archivedTotal}</span></button>
      <button type="button" data-data-tab="history" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><Clock3 size={15}/> 历史记录 <span>{planMeta.timeEntries.length + planMeta.focusSessions.length + planMeta.checkinRecords.length}</span></button>
      <button type="button" data-data-tab="copies" className={tab === 'copies' ? 'active' : ''} onClick={() => setTab('copies')}><HardDrive size={15}/> 数据副本 <span>{localStats?.keyCount ?? 0}</span></button>
    </nav>

    {tab === 'archive' && <section className="data-panel" data-data-panel="archive">
      <div className="data-filters data-archive-filters">
        <label className="data-search"><Search size={14}/><input aria-label="搜索归档项目" value={archiveKeyword} onChange={e => setArchiveKeyword(e.target.value)} placeholder="搜索归档项目"/></label>
        <label>排序<select aria-label="归档排序" value={archiveSort} onChange={e => setArchiveSort(e.target.value as 'title' | 'size' | 'tasks')}><option value="title">按名称</option><option value="size">按大小</option><option value="tasks">按任务数</option></select></label>
      </div>
      {archived.length === 0 ? <div className="data-empty"><Archive size={24}/><b>{archivedTotal === 0 ? '没有归档项目' : '没有匹配的归档项目'}</b><p>{archivedTotal === 0 ? '归档项目会保留全部数据，但不出现在默认项目列表。' : '调整搜索条件后重试。'}</p></div> : <>
        <div className="data-card-grid">
          {visibleArchived.map(project => {
            const related = relatedCounts(project, planMeta)
            return <article className="data-card" key={project.id} data-archive-project={project.id}>
              <div className="data-card-head"><div><b>{project.title}</b><small>{project.description || '归档项目'}</small></div><span className="storage-tag normal">{formatBytes(projectBytes(project))}</span></div>
              <div className="data-card-meta"><span>{project.stages.length} 阶段</span><span>{allTasks(project).length} 任务</span><span>{related.timeEntries} 计时</span><span>{related.focusSessions} 专注</span><span>{related.reviews} 复盘</span></div>
              <div className="data-card-actions">
                <button type="button" className="secondary-btn small" onClick={() => setArchiveDetail(project)}>查看详情</button>
                <button type="button" className="secondary-btn small" onClick={() => onRestoreProject(project)}><RotateCcw size={13}/> 恢复</button>
                <button type="button" className="danger-btn small" onClick={() => setArchiveDelete(project)}><Trash2 size={13}/> 永久删除</button>
              </div>
            </article>
          })}
        </div>
        <Pager page={safeArchivePage} pageCount={archivePageCount} total={archived.length} onPage={setArchivePage}/>
      </>}
    </section>}

    {tab === 'history' && <section className="data-panel" data-data-panel="history">
      <div className="segmented data-kind-tabs">{(['timeEntries', 'focusSessions', 'checkinRecords'] as CleanupKind[]).map(value => <button key={value} type="button" data-history-kind={value} className={kind === value ? 'active' : ''} onClick={() => setKind(value)}>{kindLabels[value]}</button>)}</div>
      <div className="data-filters">
        <label className="data-search"><Search size={14}/><input aria-label="搜索历史记录" value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索任务、项目或内容"/></label>
        <label>开始日期<input aria-label="历史开始日期" type="date" value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>结束日期<input aria-label="历史结束日期" type="date" value={end} onChange={e => setEnd(e.target.value)}/></label>
        <label>项目<select aria-label="按项目筛选" value={projectFilter} onChange={e => setProjectFilter(e.target.value)}><option value="">全部项目</option>{projectOptions.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
        <label>任务<select aria-label="按任务筛选" value={taskFilter} onChange={e => setTaskFilter(e.target.value)}><option value="">全部任务</option>{taskOptions.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
      </div>
      <div className="data-selection-bar">
        <span>筛选结果 {formatInt(filtered.length)} 条 · 已选 {formatInt(selected.size)} 条</span>
        <div>
          <button type="button" className="text-btn small" onClick={selectAllFiltered} disabled={filtered.length === 0}>全选筛选结果</button>
          <button type="button" className="text-btn small" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>清除选择</button>
          <button type="button" className="danger-btn small" disabled={selected.size === 0} onClick={() => { if (selectedPreview) setCleanupState({ kind, preview: selectedPreview, recordIds: selectedItems.map(item => item.id) }) }}><Trash2 size={13}/> 清理选中</button>
        </div>
      </div>
      {filtered.length === 0 ? <div className="data-empty"><Clock3 size={24}/><b>没有匹配记录</b><p>调整类型、日期、项目或搜索条件后重试。</p></div> : <>
        <div className="data-record-list">
          {visible.length > 0 && <label className="data-select-page check-row"><input type="checkbox" checked={allPageSelected} onChange={togglePageSelection}/><span className="custom-check"/><span>全选当前页</span></label>}
          {visible.map(item => <div className={`data-record-row ${selected.has(item.id) ? 'selected' : ''}`} key={item.id} data-history-id={item.id}>
            <label className="check-row data-record-check"><input type="checkbox" checked={selected.has(item.id)} onChange={e => { const next = new Set(selected); if (e.target.checked) next.add(item.id); else next.delete(item.id); setSelected(next) }}/><span className="custom-check"/></label>
            <div className="data-record-main"><b>{item.title}</b><small>{item.projectTitle} · {item.detail}</small></div>
            <span className="data-record-date">{item.date}</span>
            <span className="data-record-size">{formatBytes(item.bytes)}</span>
          </div>)}
        </div>
        <Pager page={safePage} pageCount={pageCount} total={filtered.length} onPage={setPage}/>
      </>}
    </section>}

    {tab === 'copies' && <section className="data-panel" data-data-panel="copies">
      <div className="data-filters">
        <label className="data-search"><Search size={14}/><input aria-label="搜索数据副本" value={copyKeyword} onChange={e => setCopyKeyword(e.target.value)} placeholder="搜索 key、类型或摘要"/></label>
        <label>分类<select aria-label="副本分类" value={copyFilter} onChange={e => setCopyFilter(e.target.value)}><option value="all">全部</option><option value="main">主数据</option><option value="cloud-draft">云端草稿</option><option value="cloud-ack">云端确认</option><option value="cloud-emergency">冲突/应急副本</option><option value="backup">本地备份</option><option value="other">其他</option></select></label>
      </div>
      {!localStats ? <div className="data-empty"><HardDrive size={24}/><b>统计中…</b></div> : !localStats.available ? <div className="data-empty"><ShieldAlert size={24}/><b>localStorage 不可用</b><p>{localStats.reason || '浏览器拒绝访问'}</p></div> : copyRows.length === 0 ? <div className="data-empty"><HardDrive size={24}/><b>没有匹配副本</b><p>调整分类或搜索条件后重试。</p></div> : <>
        <div className="data-copy-list">
          {visibleCopies.map(item => {
            let protectedReason = protectedKeys[item.key] || (item.key.startsWith('planflow-v1-reviews') ? '旧复盘数据，本轮约束要求保留' : '')
            if (item.description.empty && (
              item.category === 'cloud-ack'
              || (item.category === 'cloud-draft' && !pending)
              || (item.category === 'cloud-emergency' && !pending)
            )) protectedReason = ''
            const restorable = item.description.valid && !item.description.empty
              && item.category !== 'legacy-reviews' && item.category !== 'template-draft'
              && item.category !== 'other'
            const restoreReason = restorable ? '' : item.description.empty ? '空副本不可恢复' : !item.description.valid ? '无法解析，不可恢复' : '非项目副本不可恢复'
            const currentIds = new Set(projects.filter(project => !project.isSystem).map(project => project.id))
            const copyIds = new Set(copyProjectIds(item.value))
            return <article className="data-copy-card" key={item.key} data-copy-key={item.key}>
              <div className="data-card-head"><div><code>{item.key}</code><small>{item.label} · {item.description.summary}</small></div><span className="storage-tag normal">{formatBytes(item.bytes)}</span></div>
              <div className="data-card-meta">
                <span>创建/更新：{formatTime(item.description.createdAt)}</span>
                {item.description.empty && <span className="storage-tag duplicate">空副本</span>}
                {!item.description.valid && !item.description.empty && <span className="storage-tag duplicate">无法解析</span>}
                {item.duplicateGroup && <span className="storage-tag duplicate">疑似重复</span>}
                {protectedReason && <span className="copy-locked"><ShieldAlert size={12}/> {protectedReason}</span>}
                {!protectedReason && restoreReason && <span className="copy-locked"><ShieldAlert size={12}/> {restoreReason}</span>}
              </div>
              <div className="data-card-actions">
                <button type="button" className="text-btn small" onClick={() => setExpandedKey(expandedKey === item.key ? null : item.key)}>{expandedKey === item.key ? <ChevronDown size={13}/> : <ChevronRight size={13}/>} 查看</button>
                <button type="button" className="secondary-btn small" onClick={() => onExportStorageKey(item.key)}><Download size={13}/> 导出</button>
                <button type="button" className="secondary-btn small" disabled={!restorable} title={restoreReason || '用该副本覆盖当前数据'} onClick={() => openRestore(item)}><RotateCcw size={13}/> 恢复</button>
                <button type="button" className="danger-btn small" disabled={Boolean(protectedReason)} title={protectedReason || '永久删除该副本'} onClick={() => { setDeleteCopyKey(item.key); setDeleteCopySummary(item.description.summary) }}><Trash2 size={13}/> 删除</button>
              </div>
              {expandedKey === item.key && <div className="copy-detail"><p className="storage-note">对比当前数据：共同 {[...currentIds].filter(id => copyIds.has(id)).length} · 副本独有 {copyIds.size - [...currentIds].filter(id => copyIds.has(id)).length} · 当前独有 {currentIds.size - [...currentIds].filter(id => copyIds.has(id)).length}</p><pre className="copy-preview">{item.value.slice(0, 2400)}{item.value.length > 2400 ? '\n…（已截断）' : ''}</pre></div>}
            </article>
          })}
        </div>
        <Pager page={safeCopyPage} pageCount={copyPageCount} total={copyRows.length} onPage={setCopyPage}/>
      </>}
    </section>}

    {archiveDetail && <Modal title={`归档项目 · ${archiveDetail.title}`} onClose={() => setArchiveDetail(null)}>
      <div className="data-detail"><p>{archiveDetail.description || '归档项目'}</p><div className="data-card-meta"><span>{archiveDetail.stages.length} 阶段</span><span>{allTasks(archiveDetail).length} 任务</span><span>{formatBytes(projectBytes(archiveDetail))}</span></div><div className="data-detail-stages">{archiveDetail.stages.map(stage => <section key={stage.id}><b>{stage.title}</b><small>{stage.tasks.length} 个任务</small>{stage.tasks.slice(0, 6).map(task => <span key={task.id}>· {task.title}</span>)}{stage.tasks.length > 6 && <span>… 还有 {stage.tasks.length - 6} 个任务</span>}</section>)}</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setArchiveDetail(null)}>关闭</button></div></div>
    </Modal>}

    {archiveDelete && <DeleteProjectModal project={archiveDelete} related={relatedCounts(archiveDelete, planMeta)} onClose={() => setArchiveDelete(null)} onConfirm={() => onPermanentDeleteProject(archiveDelete)} onExport={() => onExportJson({ version: 4, exportedAt: new Date().toISOString(), action: 'delete-project', project: archiveDelete, related: relatedCounts(archiveDelete, planMeta), projects, reviews: planMeta.reviews }, `planflow-project-${archiveDelete.id}-${today}.json`)}/>}

    {cleanupState && <CleanupModal kind={cleanupState.kind} preview={cleanupState.preview} recordIds={cleanupState.recordIds} onClose={closeCleanup} onConfirm={onCleanup} onExport={exportCleanup}/>}

    {deleteCopyKey && <CopyDeleteModal storageKey={deleteCopyKey} summary={deleteCopySummary} onClose={() => setDeleteCopyKey(null)} onConfirm={confirmCopyDelete} onExport={() => onExportStorageKey(deleteCopyKey)}/>}

    {restoreState && <RestoreCopyModal storageKey={restoreState.key} label={restoreState.label} candidate={restoreState.projects} currentProjects={projects} error={restoreState.error} onClose={() => setRestoreState(null)} onConfirm={() => onRestoreStorageKey(restoreState.key)} onExport={() => onExportJson({ version: 4, exportedAt: new Date().toISOString(), action: 'before-restore-copy', projects, reviews: planMeta.reviews }, `planflow-before-restore-${today}.json`)}/>}

    <p className="storage-note data-footnote">所有删除都作用于真实数据源；云端模式会显示“待同步”直到服务端确认。受保护的主数据、ACK、当前待同步草稿和旧复盘数据不能在此删除。</p>
  </div>
}
