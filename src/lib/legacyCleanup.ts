import type { PlanMeta, Project } from '../types'
import { getStorage } from '../storage'

const LEGACY_LOCAL_LOG_KEY = 'planflow-v1-local-cleanup-log'

/** Remove only the obsolete cleanup-log field; keep tombstones and summaries. */
export function stripLegacyCleanupLogs(projects: Project[]): { projects: Project[]; changed: boolean } {
  let changed = false
  const next = projects.map(project => {
    if (!project.planflowMeta) return project
    const meta = project.planflowMeta as PlanMeta & { cleanupLogs?: unknown }
    if (!('cleanupLogs' in meta)) return project
    changed = true
    const { cleanupLogs: _legacy, ...rest } = meta
    return { ...project, planflowMeta: rest }
  })
  return changed ? { projects: next, changed } : { projects, changed }
}

/** Old local cleanup logs have no remaining consumer; remove the key once. */
export function clearLegacyLocalCleanupLog(): void {
  try {
    getStorage()?.removeItem(LEGACY_LOCAL_LOG_KEY)
  } catch {
    // Legacy log cleanup must never block the app.
  }
}
