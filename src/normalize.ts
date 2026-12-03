import type { Priority, Project, Stage, Status, Subtask, Task } from './types'
import { isDateString } from './date'

export interface NormalizeReport {
  changed: boolean
  repaired: number
  dropped: number
  issues: string[]
}

export interface NormalizeResult {
  projects: Project[]
  report: NormalizeReport
}

type Obj = Record<string, unknown>

interface NoteItem {
  id: string
  date: string
  content: string
}

interface ResourceItem {
  id: string
  title: string
  url: string
}

interface Ctx {
  repaired: number
  dropped: number
  issues: string[]
  usedIds: Set<string>
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const PROJECT_KEYS = new Set(['id', 'title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate', 'stages', 'isDemo', 'pinned', 'notes', 'isTemplate'])
const STAGE_KEYS = new Set(['id', 'title', 'description', 'startDate', 'endDate', 'tasks'])
const TASK_KEYS = new Set(['id', 'title', 'description', 'status', 'priority', 'startDate', 'dueDate', 'estimatedHours', 'completionCriteria', 'steps', 'cautions', 'subtasks', 'notes', 'resources', 'actualHours', 'tags', 'completedAt'])
const SUBTASK_KEYS = new Set(['id', 'title', 'done'])
const NOTE_KEYS = new Set(['id', 'date', 'content'])
const RESOURCE_KEYS = new Set(['id', 'title', 'url'])

const PRIORITIES: Priority[] = ['high', 'medium', 'low']
const TASK_STATUSES: Status[] = ['todo', 'doing', 'done', 'paused']
const PROJECT_STATUSES: Project['status'][] = ['todo', 'active', 'paused', 'done', 'archived']

function isPlainObject(value: unknown): value is Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isJsonSafe(value: unknown, depth = 0, stack: object[] = []): boolean {
  if (depth > 20) return false
  if (value === null) return true
  const type = typeof value
  if (type === 'string' || type === 'boolean') return true
  if (type === 'number') return Number.isFinite(value as number)
  if (type !== 'object') return false
  const object = value as object
  if (stack.includes(object)) return false
  const nextStack = [...stack, object]
  if (Array.isArray(object)) return object.every(item => isJsonSafe(item, depth + 1, nextStack))
  if (!isPlainObject(object)) return false
  return Object.keys(object).every(key => !DANGEROUS_KEYS.has(key) && isJsonSafe(object[key], depth + 1, nextStack))
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function extrasOf(raw: Obj, known: Set<string>): Obj {
  const extras: Obj = {}
  for (const key of Object.keys(raw)) {
    if (known.has(key) || DANGEROUS_KEYS.has(key)) continue
    const value = raw[key]
    if (isJsonSafe(value)) extras[key] = cloneJson(value)
  }
  return extras
}

function repair(ctx: Ctx, message: string): void {
  ctx.repaired += 1
  if (ctx.issues.length < 50) ctx.issues.push(message)
}

function asString(value: unknown, fallback: string, ctx: Ctx, label: string, key: string): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') {
    repair(ctx, `${label} 的 ${key} 已转为文本`)
    return String(value)
  }
  repair(ctx, `${label} 的 ${key} 缺失或非法，已使用默认值`)
  return fallback
}

function asEnum<T extends string>(value: unknown, allowed: T[], fallback: T, ctx: Ctx, label: string, key: string): T {
  if (typeof value === 'string' && (allowed as string[]).includes(value)) return value as T
  repair(ctx, `${label} 的 ${key} 非法，已使用默认值`)
  return fallback
}

function asNumber(value: unknown, ctx: Ctx, label: string, key: string): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) {
      repair(ctx, `${label} 的 ${key} 已转为数字`)
      return parsed
    }
  }
  repair(ctx, `${label} 的 ${key} 非法，已使用 0`)
  return 0
}

function asDate(value: unknown, ctx: Ctx, label: string, key: string): string {
  if (value === '') return ''
  if (value === undefined || value === null) {
    repair(ctx, `${label} 的 ${key} 缺失，已留空`)
    return ''
  }
  if (isDateString(value)) return value
  repair(ctx, `${label} 的 ${key} 不是有效日期，已留空`)
  return ''
}

function asBoolean(value: unknown, ctx: Ctx, label: string, key: string): boolean {
  if (typeof value === 'boolean') return value
  repair(ctx, `${label} 的 ${key} 非布尔值，已使用 false`)
  return false
}

function asStringArray(value: unknown, ctx: Ctx, label: string, key: string): string[] {
  if (Array.isArray(value)) {
    const result: string[] = []
    value.forEach((item, index) => {
      if (typeof item === 'string') {
        result.push(item)
      } else if (typeof item === 'number' || typeof item === 'boolean') {
        repair(ctx, `${label} 的 ${key}[${index}] 已转为文本`)
        result.push(String(item))
      } else {
        repair(ctx, `${label} 的 ${key}[${index}] 不是文本，已忽略`)
      }
    })
    return result
  }
  if (typeof value === 'string') {
    repair(ctx, `${label} 的 ${key} 已按换行拆分为列表`)
    return value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  }
  repair(ctx, `${label} 的 ${key} 缺失或非法，已使用空列表`)
  return []
}

function asOptionalTags(value: unknown, ctx: Ctx, label: string): string[] {
  if (typeof value === 'string') {
    return value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)
  }
  return asStringArray(value, ctx, label, 'tags')
}

function uniqueId(value: unknown, fallback: string, ctx: Ctx, label: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  let base = text
  if (!base) {
    repair(ctx, `${label} 缺少 id，已自动生成`)
    base = fallback
  } else if (text !== value) {
    repair(ctx, `${label} 的 id 含多余空格，已清理`)
  }
  let id = base
  let suffix = 2
  while (ctx.usedIds.has(id)) {
    id = `${base}-${suffix}`
    suffix += 1
  }
  if (id !== base) repair(ctx, `${label} 的 id 重复，已重命名`)
  ctx.usedIds.add(id)
  return id
}

function normalizeNote(raw: unknown, index: number, ctx: Ctx, label: string): NoteItem | null {
  let source: Obj
  if (typeof raw === 'string') {
    repair(ctx, `${label} 的记录 ${index + 1} 是文本，已转换为记录对象`)
    source = { content: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${label} 的记录 ${index + 1} 不是对象，已忽略`)
    return null
  }
  return {
    ...extrasOf(source, NOTE_KEYS),
    id: uniqueId(source.id, `auto-note-${index}`, ctx, `${label} 的记录 ${index + 1}`),
    date: asDate(source.date, ctx, `${label} 的记录 ${index + 1}`, 'date'),
    content: asString(source.content, '', ctx, `${label} 的记录 ${index + 1}`, 'content'),
  } as NoteItem
}

function normalizeResource(raw: unknown, index: number, ctx: Ctx, label: string): ResourceItem | null {
  let source: Obj
  if (typeof raw === 'string') {
    repair(ctx, `${label} 的资料 ${index + 1} 是文本，已转换为资料对象`)
    source = { title: raw, url: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${label} 的资料 ${index + 1} 不是对象，已忽略`)
    return null
  }
  return {
    ...extrasOf(source, RESOURCE_KEYS),
    id: uniqueId(source.id, `auto-res-${index}`, ctx, `${label} 的资料 ${index + 1}`),
    title: asString(source.title, '未命名资料', ctx, `${label} 的资料 ${index + 1}`, 'title'),
    url: asString(source.url, '', ctx, `${label} 的资料 ${index + 1}`, 'url'),
  } as ResourceItem
}

function normalizeSubtask(raw: unknown, index: number, ctx: Ctx, label: string): Subtask | null {
  let source: Obj
  if (typeof raw === 'string') {
    repair(ctx, `${label} 的子任务 ${index + 1} 是文本，已转换为子任务对象`)
    source = { title: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${label} 的子任务 ${index + 1} 不是对象，已忽略`)
    return null
  }
  return {
    ...extrasOf(source, SUBTASK_KEYS),
    id: uniqueId(source.id, `auto-sub-${index}`, ctx, `${label} 的子任务 ${index + 1}`),
    title: asString(source.title, `子任务 ${index + 1}`, ctx, `${label} 的子任务 ${index + 1}`, 'title'),
    done: asBoolean(source.done, ctx, `${label} 的子任务 ${index + 1}`, 'done'),
  } as Subtask
}

function normalizeTask(raw: Obj, index: number, stageIndex: number, ctx: Ctx, label: string): Task {
  const extras = extrasOf(raw, TASK_KEYS)
  const subtaskList = Array.isArray(raw.subtasks)
    ? raw.subtasks.map((item, i) => normalizeSubtask(item, i, ctx, label)).filter((item): item is Subtask => item !== null)
    : []
  if (!Array.isArray(raw.subtasks)) {
    repair(ctx, `${label} 的 subtasks 缺失或不是列表，已重置`)
  }
  const noteList = Array.isArray(raw.notes)
    ? raw.notes.map((item, i) => normalizeNote(item, i, ctx, label)).filter((item): item is NoteItem => item !== null)
    : typeof raw.notes === 'string'
      ? raw.notes.split(/\r?\n/).map(item => item.trim()).filter(Boolean).map((content, i) => normalizeNote(content, i, ctx, label)).filter((item): item is NoteItem => item !== null)
      : []
  if (!Array.isArray(raw.notes) && typeof raw.notes !== 'string') {
    repair(ctx, `${label} 的 notes 缺失或不是列表，已重置`)
  }
  const resourceList = Array.isArray(raw.resources)
    ? raw.resources.map((item, i) => normalizeResource(item, i, ctx, label)).filter((item): item is ResourceItem => item !== null)
    : []
  if (!Array.isArray(raw.resources)) {
    repair(ctx, `${label} 的 resources 缺失或不是列表，已重置`)
  }
  return {
    ...extras,
    id: uniqueId(raw.id, `auto-p${stageIndex}-t${index}`, ctx, label),
    title: asString(raw.title, `任务 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    status: asEnum(raw.status, TASK_STATUSES, 'todo', ctx, label, 'status'),
    priority: asEnum(raw.priority, PRIORITIES, 'medium', ctx, label, 'priority'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    dueDate: asDate(raw.dueDate, ctx, label, 'dueDate'),
    estimatedHours: asNumber(raw.estimatedHours, ctx, label, 'estimatedHours'),
    completionCriteria: asString(raw.completionCriteria, '', ctx, label, 'completionCriteria'),
    steps: asStringArray(raw.steps, ctx, label, 'steps'),
    cautions: asStringArray(raw.cautions, ctx, label, 'cautions'),
    subtasks: subtaskList,
    notes: noteList,
    resources: resourceList,
    ...(raw.actualHours !== undefined ? { actualHours: asNumber(raw.actualHours, ctx, label, 'actualHours') } : {}),
    ...(raw.tags !== undefined ? { tags: asOptionalTags(raw.tags, ctx, label) } : {}),
    ...(raw.completedAt !== undefined ? { completedAt: asDate(raw.completedAt, ctx, label, 'completedAt') } : {}),
  } as Task
}

function normalizeStage(raw: Obj, index: number, projectIndex: number, ctx: Ctx, label: string): Stage {
  const extras = extrasOf(raw, STAGE_KEYS)
  const taskList: Task[] = []
  if (Array.isArray(raw.tasks)) {
    raw.tasks.forEach((item, taskIndex) => {
      if (isPlainObject(item)) {
        taskList.push(normalizeTask(item, taskIndex, index, ctx, `${label} 的任务 ${taskIndex + 1}`))
      } else {
        ctx.issues.length < 50 && ctx.issues.push(`${label} 的任务 ${taskIndex + 1} 不是对象，已忽略`)
        ctx.dropped += 1
      }
    })
  } else {
    repair(ctx, `${label} 的 tasks 缺失或不是列表，已重置`)
  }
  return {
    ...extras,
    id: uniqueId(raw.id, `auto-p${projectIndex}-s${index}`, ctx, label),
    title: asString(raw.title, `阶段 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    endDate: asDate(raw.endDate, ctx, label, 'endDate'),
    tasks: taskList,
  } as Stage
}

function normalizeProject(raw: Obj, index: number, ctx: Ctx): Project {
  const label = `项目 ${index + 1}`
  const extras = extrasOf(raw, PROJECT_KEYS)
  const stageList: Stage[] = []
  if (Array.isArray(raw.stages)) {
    raw.stages.forEach((item, stageIndex) => {
      if (isPlainObject(item)) {
        stageList.push(normalizeStage(item, stageIndex, index, ctx, `${label} 的阶段 ${stageIndex + 1}`))
      } else {
        ctx.issues.length < 50 && ctx.issues.push(`${label} 的阶段 ${stageIndex + 1} 不是对象，已忽略`)
        ctx.dropped += 1
      }
    })
  } else {
    repair(ctx, `${label} 的 stages 缺失或不是列表，已重置`)
  }

  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : '#6d75df'
  if (color !== raw.color) repair(ctx, `${label} 的颜色非法，已使用默认色`)

  const project: Obj = {
    ...extras,
    id: uniqueId(raw.id, `auto-project-${index}`, ctx, label),
    title: asString(raw.title, `项目 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    category: asString(raw.category, '个人项目', ctx, label, 'category'),
    color,
    priority: asEnum(raw.priority, PRIORITIES, 'medium', ctx, label, 'priority'),
    status: asEnum(raw.status, PROJECT_STATUSES, 'active', ctx, label, 'status'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    endDate: asDate(raw.endDate, ctx, label, 'endDate'),
    stages: stageList,
  }
  if (typeof raw.isDemo === 'boolean') project.isDemo = raw.isDemo
  else if (raw.isDemo !== undefined) repair(ctx, `${label} 的 isDemo 非布尔值，已忽略`)
  if (typeof raw.pinned === 'boolean') project.pinned = raw.pinned
  else if (raw.pinned !== undefined) repair(ctx, `${label} 的 pinned 非布尔值，已忽略`)
  if (typeof raw.isTemplate === 'boolean') project.isTemplate = raw.isTemplate
  else if (raw.isTemplate !== undefined) repair(ctx, `${label} 的 isTemplate 非布尔值，已忽略`)
  if (raw.notes !== undefined) project.notes = asString(raw.notes, '', ctx, label, 'notes')
  return project as unknown as Project
}

export function normalizeProjects(input: unknown): NormalizeResult {
  const ctx: Ctx = { repaired: 0, dropped: 0, issues: [], usedIds: new Set() }
  if (!Array.isArray(input)) {
    return {
      projects: [],
      report: { changed: true, repaired: 0, dropped: 0, issues: ['根节点不是项目数组'] },
    }
  }

  const projects: Project[] = []
  let dropped = 0
  input.forEach((item, index) => {
    if (!isPlainObject(item)) {
      dropped += 1
      if (ctx.issues.length < 50) ctx.issues.push(`项目 ${index + 1} 不是对象，已忽略`)
      return
    }
    projects.push(normalizeProject(item, index, ctx))
  })

  const totalDropped = dropped + ctx.dropped
  return {
    projects,
    report: {
      changed: ctx.repaired > 0 || totalDropped > 0,
      repaired: ctx.repaired,
      dropped: totalDropped,
      issues: ctx.issues,
    },
  }
}
