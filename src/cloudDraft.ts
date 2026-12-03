import type { Project } from './types'
import { normalizeProjects } from './normalize'
import { valuesEqual } from './stableJson'
import { CORRUPT_BACKUP_PREFIX, getStorage, saveRawBackup } from './storage'

export const CLOUD_DRAFT_PREFIX = 'planflow-v2-cloud-draft:'
export const CLOUD_ACK_PREFIX = 'planflow-v2-cloud-ack:'
export const CLOUD_EMERGENCY_PREFIX = 'planflow-v2-cloud-draft-emergency:'
const TAB_ID_KEY = 'planflow-v2-tab-id'

export interface CloudDraft {
  schemaVersion: 1
  userId: string
  baseVersion: number
  localRev: number
  savedAt: string
  writerTabId: string
  stamp: string
  projects: Project[]
}

export interface CloudAck {
  schemaVersion: 1
  userId: string
  version: number
  updatedAt: string | null
  projects: Project[]
}

export interface DraftRead {
  draft: CloudDraft | null
  corrupt: boolean
}

export interface AckRead {
  ack: CloudAck | null
  corrupt: boolean
}

export interface DraftWriteResult {
  ok: boolean
  draft?: CloudDraft
  conflict?: CloudDraft
  error?: string
}

export interface AckWriteResult {
  ok: boolean
  ack?: CloudAck
  error?: string
}

export function getTabId(): string {
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_KEY)
    if (existing) return existing
    const generated = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    window.sessionStorage.setItem(TAB_ID_KEY, generated)
    return generated
  } catch {
    return `tab-${Math.random().toString(36).slice(2, 10)}`
  }
}

function makeStamp(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function normalizeProjectList(value: unknown): Project[] | null {
  if (!Array.isArray(value)) return null
  const { projects } = normalizeProjects(value)
  if (value.length > 0 && projects.length === 0) return null
  return projects
}

function parseDraft(raw: string, userId: string): CloudDraft | null {
  try {
    const value = JSON.parse(raw) as Partial<CloudDraft> | null
    if (!value || value.schemaVersion !== 1 || value.userId !== userId) return null
    const projects = normalizeProjectList(value.projects)
    if (!projects) return null
    if (typeof value.baseVersion !== 'number' || !Number.isFinite(value.baseVersion) || value.baseVersion < 0) return null
    return {
      schemaVersion: 1,
      userId,
      baseVersion: value.baseVersion,
      localRev: typeof value.localRev === 'number' && Number.isFinite(value.localRev) ? value.localRev : 0,
      savedAt: typeof value.savedAt === 'string' ? value.savedAt : new Date(0).toISOString(),
      writerTabId: typeof value.writerTabId === 'string' ? value.writerTabId : '',
      stamp: typeof value.stamp === 'string' ? value.stamp : '',
      projects,
    }
  } catch {
    return null
  }
}

function parseAck(raw: string, userId: string): CloudAck | null {
  try {
    const value = JSON.parse(raw) as Partial<CloudAck> | null
    if (!value || value.schemaVersion !== 1 || value.userId !== userId) return null
    const projects = normalizeProjectList(value.projects)
    if (!projects) return null
    if (typeof value.version !== 'number' || !Number.isFinite(value.version) || value.version < 0) return null
    return {
      schemaVersion: 1,
      userId,
      version: value.version,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
      projects,
    }
  } catch {
    return null
  }
}

export function readDraft(userId: string): DraftRead {
  const storage = getStorage()
  if (!storage) return { draft: null, corrupt: false }
  let raw: string | null = null
  try {
    raw = storage.getItem(CLOUD_DRAFT_PREFIX + userId)
  } catch {
    return { draft: null, corrupt: false }
  }
  if (!raw) return { draft: null, corrupt: false }
  const draft = parseDraft(raw, userId)
  if (!draft) {
    saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)
    return { draft: null, corrupt: true }
  }
  return { draft, corrupt: false }
}

export function writeDraft(draft: CloudDraft, expectedStamp: string | null): DraftWriteResult {
  const storage = getStorage()
  if (!storage) return { ok: false, error: '浏览器存储不可用' }
  const key = CLOUD_DRAFT_PREFIX + draft.userId
  try {
    const currentRaw = storage.getItem(key)
    if (currentRaw) {
      const current = parseDraft(currentRaw, draft.userId)
      if (!current) {
        saveRawBackup(currentRaw, CORRUPT_BACKUP_PREFIX)
      } else if (
        current.writerTabId !== draft.writerTabId
        && current.stamp !== expectedStamp
        && !valuesEqual(current.projects, draft.projects)
      ) {
        return { ok: false, conflict: current }
      }
    }
    const next: CloudDraft = {
      ...draft,
      savedAt: new Date().toISOString(),
      stamp: makeStamp(),
    }
    storage.setItem(key, JSON.stringify(next))
    return { ok: true, draft: next }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export function writeEmergencyDraft(draft: CloudDraft): DraftWriteResult {
  const storage = getStorage()
  if (!storage) return { ok: false, error: '浏览器存储不可用' }
  const key = `${CLOUD_EMERGENCY_PREFIX}${draft.userId}:${draft.writerTabId}`
  try {
    const next: CloudDraft = { ...draft, savedAt: new Date().toISOString(), stamp: makeStamp() }
    storage.setItem(key, JSON.stringify(next))
    return { ok: true, draft: next }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export function readEmergencyDraft(userId: string, tabId: string): DraftRead {
  const storage = getStorage()
  if (!storage) return { draft: null, corrupt: false }
  const key = `${CLOUD_EMERGENCY_PREFIX}${userId}:${tabId}`
  let raw: string | null = null
  try {
    raw = storage.getItem(key)
  } catch {
    return { draft: null, corrupt: false }
  }
  if (!raw) return { draft: null, corrupt: false }
  const draft = parseDraft(raw, userId)
  if (!draft) {
    saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)
    return { draft: null, corrupt: true }
  }
  return { draft, corrupt: false }
}

export function clearDraft(userId: string, expectedStamp?: string | null): boolean {
  const storage = getStorage()
  if (!storage) return false
  const key = CLOUD_DRAFT_PREFIX + userId
  try {
    const raw = storage.getItem(key)
    if (!raw) return true
    const current = parseDraft(raw, userId)
    if (expectedStamp && current && current.stamp !== expectedStamp) return false
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export function readAck(userId: string): AckRead {
  const storage = getStorage()
  if (!storage) return { ack: null, corrupt: false }
  let raw: string | null = null
  try {
    raw = storage.getItem(CLOUD_ACK_PREFIX + userId)
  } catch {
    return { ack: null, corrupt: false }
  }
  if (!raw) return { ack: null, corrupt: false }
  const ack = parseAck(raw, userId)
  if (!ack) {
    saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)
    return { ack: null, corrupt: true }
  }
  return { ack, corrupt: false }
}

export function writeAck(ack: CloudAck): AckWriteResult {
  const storage = getStorage()
  if (!storage) return { ok: false, error: '浏览器存储不可用' }
  const key = CLOUD_ACK_PREFIX + ack.userId
  try {
    const raw = storage.getItem(key)
    const current = raw ? parseAck(raw, ack.userId) : null
    if (current && current.version > ack.version) return { ok: true, ack: current }
    storage.setItem(key, JSON.stringify(ack))
    return { ok: true, ack }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
