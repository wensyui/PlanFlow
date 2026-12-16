import type { Subtask } from '../types'

function clone(list: Subtask[]): Subtask[] {
  return JSON.parse(JSON.stringify(list)) as Subtask[]
}

function findNode(list: Subtask[], id: string): Subtask | null {
  for (const node of list) {
    if (node.id === id) return node
    const child = node.children?.length ? findNode(node.children, id) : null
    if (child) return child
  }
  return null
}

function findSiblings(list: Subtask[], id: string): Subtask[] | null {
  if (list.some(node => node.id === id)) return list
  for (const node of list) {
    if (!node.children?.length) continue
    const found = findSiblings(node.children, id)
    if (found) return found
  }
  return null
}

function setTreeDone(node: Subtask, done: boolean): void {
  node.done = done
  for (const child of node.children ?? []) setTreeDone(child, done)
}

/** Return a new tree with every node, including nested children, marked undone. */
export function resetSubtaskCompletion(list: Subtask[]): Subtask[] {
  return list.map(node => ({
    ...node,
    done: false,
    ...(node.children?.length ? { children: resetSubtaskCompletion(node.children) } : {}),
  }))
}

/** Parent completion always follows its children. Leaf completion stays manual. */
export function recomputeSubtaskDone(list: Subtask[]): Subtask[] {
  for (const node of list) {
    if (!node.children?.length) continue
    recomputeSubtaskDone(node.children)
    node.done = node.children.every(child => child.done)
  }
  return list
}

export function toggleSubtaskTree(list: Subtask[], id: string, done: boolean): Subtask[] {
  const next = clone(list)
  const node = findNode(next, id)
  if (!node) return list
  setTreeDone(node, done)
  return recomputeSubtaskDone(next)
}

export function addSubtaskNode(list: Subtask[], parentId: string | null | undefined, child: Subtask): Subtask[] {
  const next = clone(list)
  if (!parentId) return recomputeSubtaskDone([...next, child])
  const parent = findNode(next, parentId)
  if (!parent) return list
  parent.children = [...(parent.children ?? []), child]
  return recomputeSubtaskDone(next)
}

export function updateSubtaskTitle(list: Subtask[], id: string, title: string): Subtask[] {
  const next = clone(list)
  const node = findNode(next, id)
  if (!node) return list
  node.title = title
  return next
}

export function removeSubtaskNode(list: Subtask[], id: string): Subtask[] {
  const next = clone(list)
  const siblings = findSiblings(next, id)
  if (!siblings) return list
  const index = siblings.findIndex(node => node.id === id)
  if (index < 0) return list
  siblings.splice(index, 1)
  return recomputeSubtaskDone(next)
}

export function moveSubtaskNode(list: Subtask[], id: string, direction: -1 | 1): Subtask[] {
  const next = clone(list)
  const siblings = findSiblings(next, id)
  if (!siblings) return list
  const index = siblings.findIndex(node => node.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= siblings.length) return list
  ;[siblings[index], siblings[target]] = [siblings[target], siblings[index]]
  return next
}

export function countSubtasks(list: Subtask[]): { total: number; done: number } {
  return list.reduce((result, node) => {
    const child = countSubtasks(node.children ?? [])
    result.total += 1 + child.total
    result.done += (node.done ? 1 : 0) + child.done
    return result
  }, { total: 0, done: 0 })
}

export function allSubtasksDone(list: Subtask[]): boolean {
  return list.length > 0 && list.every(node => node.done)
}

export function hasIncompleteSubtasks(list: Subtask[]): boolean {
  return countSubtasks(list).done < countSubtasks(list).total
}

export function findSubtaskNode(list: Subtask[], id: string): Subtask | null {
  for (const node of list) {
    if (node.id === id) return node
    if (node.children?.length) {
      const child = findSubtaskNode(node.children, id)
      if (child) return child
    }
  }
  return null
}

export type TaskBoxState = 'none' | 'empty' | 'partial' | 'done'
export type ChecklistBoxState = Exclude<TaskBoxState, 'none'>

function leafStats(nodes: Subtask[]): { total: number; done: number } {
  return nodes.reduce((result, node) => {
    if (node.children?.length) {
      const child = leafStats(node.children)
      result.total += child.total
      result.done += child.done
    } else {
      result.total += 1
      result.done += node.done ? 1 : 0
    }
    return result
  }, { total: 0, done: 0 })
}

/** Recursive three-state rule used by checklist rows and task boxes. */
export function subtaskBoxState(node: Subtask): ChecklistBoxState {
  if (!node.children?.length) return node.done ? 'done' : 'empty'
  const counts = leafStats(node.children)
  if (counts.total === 0) return node.done ? 'done' : 'empty'
  if (counts.done === 0) return 'empty'
  if (counts.done === counts.total) return 'done'
  return 'partial'
}

export function subtaskListBoxState(nodes: Subtask[]): ChecklistBoxState {
  if (nodes.length === 0) return 'empty'
  const counts = leafStats(nodes)
  if (counts.done === 0) return 'empty'
  if (counts.done === counts.total) return 'done'
  return 'partial'
}

/** Visual state for a task's completion box. Manual task completion always wins. */
export function taskBoxState(task: { status: string; subtasks: Subtask[] }): TaskBoxState {
  if (task.status === 'done') return 'done'
  if (task.subtasks.length === 0) return 'none'
  return subtaskListBoxState(task.subtasks)
}

export function subtaskSearchText(list: Subtask[]): string {
  return list.map(node => `${node.title} ${node.description ?? ''} ${subtaskSearchText(node.children ?? [])}`).join(' ')
}

export interface SubtaskDrop { parentId:string|null; beforeId:string|null }

export function relocateSubtask(list:Subtask[], id:string, drop:SubtaskDrop):Subtask[] {
  const next=clone(list)
  const siblings=findSiblings(next,id)
  if(!siblings)return list
  const [node]=siblings.splice(siblings.findIndex(item=>item.id===id),1)
  // Resolve the destination after removal so the moving subtree cannot be its own parent.
  const parent=drop.parentId?findNode(next,drop.parentId):null
  if(drop.parentId&&!parent)return list
  const destination=parent?(parent.children??=[]):next
  const index=drop.beforeId===null?destination.length:destination.findIndex(item=>item.id===drop.beforeId)
  if(index<0)return list
  destination.splice(index,0,node)
  function tooDeep(items:Subtask[],depth:number):boolean {
    return items.some(item=>depth>5||tooDeep(item.children||[],depth+1))
  }
  return tooDeep(next,0)?list:recomputeSubtaskDone(next)
}
