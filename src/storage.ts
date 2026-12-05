const STORAGE_KEY = 'planflow-v1-projects'
export const PROJECTS_STORAGE_KEY = STORAGE_KEY

export const PREIMPORT_BACKUP_PREFIX = 'planflow-v1-backup-preimport-'
export const CORRUPT_BACKUP_PREFIX = 'planflow-v1-backup-corrupt-'
export const CONFLICT_BACKUP_PREFIX = 'planflow-v1-backup-conflict-'
const MAX_BACKUPS = 3

export function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function readRawProjects(): string | null {
  try {
    return getStorage()?.getItem(STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

export function saveProjects(value: unknown): { ok: boolean; error?: string } {
  const storage = getStorage()
  if (!storage) return { ok: false, error: '浏览器存储不可用' }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(value))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export function clearStoredProjects(): void {
  try {
    getStorage()?.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

export function saveRawBackup(raw: string, prefix: string): string | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const key = `${prefix}${stamp}`
    storage.setItem(key, raw)
    pruneBackups(storage, prefix)
    return key
  } catch {
    return null
  }
}

function pruneBackups(storage: Storage, prefix: string): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && key.startsWith(prefix)) keys.push(key)
    }
    keys.sort()
    while (keys.length > MAX_BACKUPS) {
      const oldest = keys.shift()
      if (oldest) storage.removeItem(oldest)
    }
  } catch {
    // ignore
  }
}

export function downloadText(text: string, filename: string, type = 'application/json'): boolean {
  try {
    const blob = new Blob([text], { type })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
    return true
  } catch {
    return false
  }
}

export function downloadJson(value: unknown, filename: string): boolean {
  try {
    return downloadText(JSON.stringify(value, null, 2), filename)
  } catch {
    return false
  }
}
