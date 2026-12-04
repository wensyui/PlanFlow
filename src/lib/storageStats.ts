import { PLAN_META_PROJECT_ID } from '../types'
import type { PlanMeta, Project, Subtask } from '../types'

export type SizeLevel = 'ok' | 'notice' | 'warning' | 'danger'

export const SIZE_NOTICE_BYTES = 256 * 1024
export const SIZE_WARNING_BYTES = 512 * 1024
export const SIZE_DANGER_BYTES = 900 * 1024

export interface ProjectSize {
  id: string
  title: string
  bytes: number
  stages: number
  tasks: number
  template: boolean
  archived: boolean
}

export interface TaskSize {
  id: string
  title: string
  projectId: string
  projectTitle: string
  stageTitle: string
  bytes: number
}

export interface DataStats {
  ok: boolean
  error?: string
  bytes: number
  level: SizeLevel
  projects: number
  stages: number
  tasks: number
  subtasks: number
  templates: number
  archived: number
  timeEntries: number
  focusSessions: number
  checkinTasks: number
  checkinRecords: number
  reviews: number
  largestProjects: ProjectSize[]
  largestTasks: TaskSize[]
}

export type KeyCategory =
  | 'main'
  | 'cloud-draft'
  | 'cloud-ack'
  | 'cloud-emergency'
  | 'backup'
  | 'legacy-reviews'
  | 'template-draft'
  | 'other'

export interface StorageKeyUsage {
  key: string
  bytes: number
  category: KeyCategory
  label: string
  fullCopy: boolean
  backup: boolean
  duplicateGroup: string | null
}

export interface DuplicateGroup {
  fingerprint: string
  keys: string[]
  bytes: number
}

export interface LocalStorageStats {
  available: boolean
  reason?: string
  totalBytes: number
  keyCount: number
  keys: StorageKeyUsage[]
  duplicateGroups: DuplicateGroup[]
}

export interface StorageEstimateResult {
  status: 'loading' | 'ok' | 'unsupported' | 'error'
  usage: number | null
  quota: number | null
  reason?: string
}

export interface CloudInfo {
  session: boolean
  version: number | null
  updatedAt: string | null
  pending: boolean
  statusLabel: string
  unavailableReason?: string
}

export interface StorageLike {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
}

export function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

export function formatBytes(bytes: number): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(2)} MB`
}

export function formatInt(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function sizeLevel(bytes: number): SizeLevel {
  if (bytes >= SIZE_DANGER_BYTES) return 'danger'
  if (bytes >= SIZE_WARNING_BYTES) return 'warning'
  if (bytes >= SIZE_NOTICE_BYTES) return 'notice'
  return 'ok'
}

export function sizeLevelLabel(level: SizeLevel): string {
  return level === 'danger' ? '高风险' : level === 'warning' ? '警告' : level === 'notice' ? '提醒' : '正常'
}

export function countSubtasks(nodes: Subtask[] | undefined): number {
  if (!Array.isArray(nodes)) return 0
  let total = 0
  for (const node of nodes) total += 1 + countSubtasks(node?.children)
  return total
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function serializedBytes(value: unknown): { bytes: number; error?: string } {
  try {
    const text = JSON.stringify(value)
    if (typeof text !== 'string') return { bytes: 0, error: 'JSON 序列化未返回字符串' }
    return { bytes: utf8Bytes(text) }
  } catch (error) {
    return { bytes: 0, error: errorMessage(error) }
  }
}

function planMetaOf(projects: Project[]): PlanMeta | null {
  const system = projects.find(project => project.id === PLAN_META_PROJECT_ID || project.isSystem)
  return system?.planflowMeta ?? null
}

export function analyzeProjects(projects: Project[]): DataStats {
  const list = Array.isArray(projects) ? projects : []
  let stages = 0
  let tasks = 0
  let subtasks = 0
  let templates = 0
  let archived = 0
  const largestProjects: ProjectSize[] = []
  const largestTasks: TaskSize[] = []

  for (const project of list) {
    if (!project || typeof project !== 'object') continue
    if (project.isSystem || project.id === PLAN_META_PROJECT_ID) continue
    const projectStages = Array.isArray(project.stages) ? project.stages : []
    let projectTasks = 0
    for (const stage of projectStages) {
      const stageTasks = Array.isArray(stage?.tasks) ? stage.tasks : []
      stages += 1
      tasks += stageTasks.length
      projectTasks += stageTasks.length
      for (const task of stageTasks) {
        if (!task || typeof task !== 'object') continue
        subtasks += countSubtasks(task.subtasks)
        const size = serializedBytes(task)
        if (!size.error) {
          largestTasks.push({
            id: String(task.id ?? ''),
            title: task.title || '未命名任务',
            projectId: String(project.id ?? ''),
            projectTitle: project.title || '未命名项目',
            stageTitle: stage.title || '未命名阶段',
            bytes: size.bytes,
          })
        }
      }
    }
    if (project.isTemplate) templates += 1
    else if (project.status === 'archived') archived += 1
    const size = serializedBytes(project)
    largestProjects.push({
      id: String(project.id ?? ''),
      title: project.title || '未命名项目',
      bytes: size.bytes,
      stages: projectStages.length,
      tasks: projectTasks,
      template: Boolean(project.isTemplate),
      archived: project.status === 'archived',
    })
  }

  const meta = planMetaOf(list)
  const total = serializedBytes(list)
  const bytes = total.bytes
  const error = total.error

  return {
    ok: !error,
    error,
    bytes,
    level: sizeLevel(bytes),
    projects: largestProjects.length,
    stages,
    tasks,
    subtasks,
    templates,
    archived,
    timeEntries: meta?.timeEntries?.length ?? 0,
    focusSessions: meta?.focusSessions?.length ?? 0,
    checkinTasks: meta?.checkinTasks?.length ?? 0,
    checkinRecords: meta?.checkinRecords?.length ?? 0,
    reviews: meta?.reviews?.length ?? 0,
    largestProjects: largestProjects.sort((a, b) => b.bytes - a.bytes).slice(0, 5),
    largestTasks: largestTasks.sort((a, b) => b.bytes - a.bytes).slice(0, 5),
  }
}

function classifyKey(key: string): { category: KeyCategory; label: string; fullCopy: boolean; backup: boolean } {
  if (key === 'planflow-v1-projects') return { category: 'main', label: '主数据', fullCopy: true, backup: false }
  if (key.startsWith('planflow-v2-cloud-draft-emergency:')) return { category: 'cloud-emergency', label: '标签页冲突副本', fullCopy: true, backup: false }
  if (key.startsWith('planflow-v2-cloud-draft:')) return { category: 'cloud-draft', label: '云端草稿', fullCopy: true, backup: false }
  if (key.startsWith('planflow-v2-cloud-ack:')) return { category: 'cloud-ack', label: '云端确认快照', fullCopy: true, backup: false }
  if (key.startsWith('planflow-v1-backup-')) return { category: 'backup', label: '本地备份', fullCopy: true, backup: true }
  if (key === 'planflow-v1-reviews' || key.startsWith('planflow-v1-reviews:')) return { category: 'legacy-reviews', label: '旧复盘数据', fullCopy: false, backup: false }
  if (key === 'planflow-v1-template-draft' || key.startsWith('planflow-v1-template-draft:')) return { category: 'template-draft', label: '模板草稿', fullCopy: false, backup: false }
  return { category: 'other', label: '其他', fullCopy: false, backup: false }
}

function fingerprint(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(16)}`
}

export function analyzeLocalStorage(storage: StorageLike | null): LocalStorageStats {
  if (!storage) {
    return { available: false, reason: '浏览器 localStorage 不可用', totalBytes: 0, keyCount: 0, keys: [], duplicateGroups: [] }
  }
  try {
    const keys: StorageKeyUsage[] = []
    let totalBytes = 0
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (!key) continue
      const value = storage.getItem(key) ?? ''
      const bytes = utf8Bytes(key) + utf8Bytes(value)
      totalBytes += bytes
      const info = classifyKey(key)
      keys.push({ key, bytes, ...info, duplicateGroup: null })
    }

    const groups = new Map<string, StorageKeyUsage[]>()
    for (const item of keys) {
      if (!item.fullCopy && !item.backup) continue
      const value = storage.getItem(item.key) ?? ''
      if (!value) continue
      const id = fingerprint(value)
      const group = groups.get(id) ?? []
      group.push(item)
      groups.set(id, group)
    }
    const duplicateGroups: DuplicateGroup[] = []
    for (const [id, group] of groups) {
      if (group.length < 2) continue
      duplicateGroups.push({ fingerprint: id, keys: group.map(item => item.key), bytes: group.reduce((sum, item) => sum + item.bytes, 0) })
      for (const item of group) item.duplicateGroup = id
    }

    return {
      available: true,
      totalBytes,
      keyCount: keys.length,
      keys,
      duplicateGroups: duplicateGroups.sort((a, b) => b.bytes - a.bytes),
    }
  } catch (error) {
    return { available: false, reason: errorMessage(error), totalBytes: 0, keyCount: 0, keys: [], duplicateGroups: [] }
  }
}

export interface StorageEntryDescription {
  createdAt: string | null
  summary: string
  projectCount: number
  taskCount: number
  valid: boolean
  empty: boolean
}

function countTree(value: unknown): { projects: number; tasks: number } {
  if (!Array.isArray(value)) return { projects: 0, tasks: 0 }
  let tasks = 0
  for (const project of value) {
    if (!project || typeof project !== 'object') continue
    const stages = Array.isArray((project as { stages?: unknown }).stages) ? (project as { stages: unknown[] }).stages : []
    for (const stage of stages) {
      if (!stage || typeof stage !== 'object') continue
      const stageTasks = Array.isArray((stage as { tasks?: unknown }).tasks) ? (stage as { tasks: unknown[] }).tasks : []
      tasks += stageTasks.length
    }
  }
  return { projects: value.length, tasks }
}

function isBusinessProject(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const record = item as Record<string, unknown>
  return typeof record.id === 'string' && (typeof record.title === 'string' || Array.isArray(record.stages))
}

export function describeStorageEntry(key: string, value: string): StorageEntryDescription {
  const rawEmpty = value.trim() === ''
  let parsed: unknown = null
  let valid = false
  if (!rawEmpty) {
    try { parsed = JSON.parse(value); valid = true } catch { valid = false }
  }
  const tree = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { projects?: unknown }).projects)
      ? (parsed as { projects: unknown[] }).projects
      : null
  const counts = countTree(tree)
  const businessProjects = tree ? tree.filter(isBusinessProject) : []
  let createdAt: string | null = null
  let summary = ''
  let empty = rawEmpty
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>
    const time = record.savedAt ?? record.updatedAt ?? record.exportedAt
    if (typeof time === 'string' && time) createdAt = time
    if (typeof record.version === 'number') summary = `版本 ${record.version}`
    if (tree) {
      empty = businessProjects.length === 0
      summary = `${summary ? `${summary} · ` : ''}${counts.projects} 个项目 · ${counts.tasks} 个任务`
    } else if (Object.keys(record).length === 0) {
      empty = true
    }
  } else if (Array.isArray(parsed)) {
    const isReviewList = parsed.some(item => item && typeof item === 'object' && typeof (item as { weekStart?: unknown }).weekStart === 'string')
    if (isReviewList) {
      empty = parsed.length === 0
      summary = `复盘数组 · ${parsed.length} 条`
    } else {
      empty = businessProjects.length === 0
      summary = `${counts.projects} 个项目 · ${counts.tasks} 个任务`
    }
  }
  if (!createdAt && key.startsWith('planflow-v1-backup-')) {
    const match = key.match(/(\d{4}-\d{2}-\d{2}T[\d-]+Z?)$/)
    if (match) createdAt = match[1]
  }
  if (empty) summary = '空副本（无有效业务数据）'
  else if (!valid) summary = '无法解析为 JSON'
  else if (!summary) summary = '其他数据'
  return { createdAt, summary, projectCount: counts.projects, taskCount: counts.tasks, valid, empty }
}

export async function readStorageEstimate(
  estimator?: (() => Promise<{ usage?: number; quota?: number }>) | null,
): Promise<StorageEstimateResult> {
  let read = estimator
  if (read === undefined) {
    read = typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function'
      ? () => navigator.storage.estimate()
      : null
  }
  if (!read) return { status: 'unsupported', usage: null, quota: null, reason: '当前浏览器不支持 navigator.storage.estimate()' }
  try {
    const result = await read()
    return {
      status: 'ok',
      usage: typeof result.usage === 'number' && Number.isFinite(result.usage) ? result.usage : null,
      quota: typeof result.quota === 'number' && Number.isFinite(result.quota) ? result.quota : null,
    }
  } catch (error) {
    return { status: 'error', usage: null, quota: null, reason: errorMessage(error) }
  }
}
