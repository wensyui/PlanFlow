import type { Project } from '../types'
import { normalizeProjects } from '../normalize'

export interface ParsedStoredProjects {
  projects: Project[]
  error?: string
}

export interface RestoreOutcome {
  ok: boolean
  error?: string
  cloud?: 'local' | 'pending'
  noChange?: boolean
  beforeProjectCount?: number
  afterProjectCount?: number
}

export function parseStoredProjects(raw: string): ParsedStoredProjects {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { projects: [], error: '副本不是有效 JSON' }
  }
  const candidate = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { projects?: unknown }).projects)
      ? (parsed as { projects: unknown[] }).projects
      : null
  if (!candidate) return { projects: [], error: '副本中没有项目数组' }
  if (candidate.length === 0) return { projects: [], error: '空副本没有可恢复的数据' }
  const normalized = normalizeProjects(candidate)
  if (normalized.projects.length === 0) return { projects: [], error: '副本数据无法识别' }
  return { projects: normalized.projects }
}
