export interface Identified { id: string }

/** Move one item before/after a target item. Order is persisted by array position. */
export function moveItemTo<T extends Identified>(list: T[], id: string, targetId: string, after: boolean): T[] {
  if (id === targetId) return list
  const from = list.findIndex(item => item.id === id)
  const target = list.findIndex(item => item.id === targetId)
  if (from < 0 || target < 0) return list
  const next = [...list]
  const [moved] = next.splice(from, 1)
  const targetIndex = next.findIndex(item => item.id === targetId)
  if (targetIndex < 0) return list
  next.splice(targetIndex + (after ? 1 : 0), 0, moved)
  return next
}

export function moveItemBy<T extends Identified>(list: T[], id: string, direction: -1 | 1): T[] {
  const index = list.findIndex(item => item.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= list.length) return list
  const next = [...list]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
