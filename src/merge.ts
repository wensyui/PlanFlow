import type { Project } from './types'
import { valuesEqual } from './stableJson'

export interface MergeConflict {
  id: string
  base: Project | null
  local: Project | null
  remote: Project | null
}

export interface MergeResult {
  merged: Project[]
  conflicts: MergeConflict[]
}

export type IdFactory = () => string

function sameProject(a: Project | null, b: Project | null): boolean {
  return valuesEqual(a, b)
}

/**
 * Project-level three-way merge.
 * - Only one side changed -> take that side.
 * - Both changed identically -> take one.
 * - Both changed differently -> record a conflict and keep local in the merged list.
 * The data model is nested; projects are identified by their top-level id.
 */
export function mergeProjectDocuments(
  base: Project[] | null,
  local: Project[],
  remote: Project[],
): MergeResult {
  const baseMap = new Map((base ?? []).map(item => [item.id, item]))
  const localMap = new Map(local.map(item => [item.id, item]))
  const remoteMap = new Map(remote.map(item => [item.id, item]))
  const ids = new Set<string>([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])
  const conflicts: MergeConflict[] = []
  const resolved = new Map<string, Project | null>()

  for (const id of ids) {
    const baseItem = baseMap.get(id) ?? null
    const localItem = localMap.get(id) ?? null
    const remoteItem = remoteMap.get(id) ?? null

    if (sameProject(localItem, remoteItem)) { resolved.set(id, localItem); continue }
    if (sameProject(localItem, baseItem)) { resolved.set(id, remoteItem); continue }
    if (sameProject(remoteItem, baseItem)) { resolved.set(id, localItem); continue }

    conflicts.push({ id, base: baseItem, local: localItem, remote: remoteItem })
    resolved.set(id, localItem)
  }

  const merged: Project[] = []
  const seen = new Set<string>()
  for (const item of local) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const value = resolved.get(item.id)
    if (value) merged.push(value)
  }
  for (const item of remote) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const value = resolved.get(item.id)
    if (value) merged.push(value)
  }
  for (const [id, value] of resolved) {
    if (value && !seen.has(id)) { merged.push(value); seen.add(id) }
  }

  return { merged, conflicts }
}

function uniqueId(makeId: IdFactory, used: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const id = makeId()
    if (id && !used.has(id)) { used.add(id); return id }
  }
  const fallback = `copy-${Date.now()}-${used.size + 1}`
  used.add(fallback)
  return fallback
}

/**
 * Deep-copy a project and regenerate every id (project, stage, task, subtask,
 * note, resource). The model has no cross-project id references; nested
 * entities are contained by their parent, so containment stays valid.
 */
export function duplicateProject(
  project: Project,
  makeId: IdFactory,
  titleSuffix: string,
  used: Set<string> = new Set<string>(),
): Project {
  const clone = JSON.parse(JSON.stringify(project)) as Project
  clone.id = uniqueId(makeId, used)
  clone.title = `${project.title}${titleSuffix}`
  clone.isDemo = false
  for (const stage of clone.stages) {
    stage.id = uniqueId(makeId, used)
    for (const task of stage.tasks) {
      task.id = uniqueId(makeId, used)
      for (const subtask of task.subtasks) subtask.id = uniqueId(makeId, used)
      for (const note of task.notes) note.id = uniqueId(makeId, used)
      for (const resource of task.resources) resource.id = uniqueId(makeId, used)
    }
  }
  return clone
}

/**
 * Resolve every conflict by keeping local data and appending a deep copy of
 * the remote project. Deletions on one side do not destroy the other side's
 * data: a changed remote project is restored as a copy, and a changed local
 * project is kept.
 */
export function mergeKeepingBoth(
  base: Project[] | null,
  local: Project[],
  remote: Project[],
  makeId: IdFactory,
  titleSuffix: string,
): Project[] {
  const { merged, conflicts } = mergeProjectDocuments(base, local, remote)
  const used = new Set<string>(merged.map(item => item.id))
  const result = [...merged]

  for (const conflict of conflicts) {
    if (!conflict.remote) continue
    if (!conflict.local) {
      result.push(duplicateProject(conflict.remote, makeId, titleSuffix, used))
      continue
    }
    if (sameProject(conflict.local, conflict.remote)) continue
    result.push(duplicateProject(conflict.remote, makeId, titleSuffix, used))
  }

  return result
}
