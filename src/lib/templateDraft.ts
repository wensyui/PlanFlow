import type { Project } from '../types'
import { getStorage } from '../storage'

const PREFIX = 'planflow-v1-template-draft'

export interface StoredTemplateDraft { source: Project; draft: Project; savedAt: string }

export function templateDraftKey(userId: string | null): string {
  return `${PREFIX}:${userId || 'local'}`
}

export function readTemplateDraft(userId: string | null): StoredTemplateDraft | null {
  try {
    const raw = getStorage()?.getItem(templateDraftKey(userId))
    if (!raw) return null
    const value = JSON.parse(raw) as StoredTemplateDraft
    if (!value || typeof value !== 'object') return null
    if (!value.source || !value.draft || !Array.isArray(value.source.stages) || !Array.isArray(value.draft.stages)) return null
    return value
  } catch {
    return null
  }
}

export function writeTemplateDraft(userId: string | null, value: { source: Project; draft: Project }): boolean {
  try {
    const storage = getStorage()
    if (!storage) return false
    storage.setItem(templateDraftKey(userId), JSON.stringify({ ...value, savedAt: new Date().toISOString() }))
    return true
  } catch {
    return false
  }
}

export function clearTemplateDraft(userId: string | null): void {
  try {
    getStorage()?.removeItem(templateDraftKey(userId))
  } catch {
    // ignore
  }
}
