import type { Project, Priority } from '../types'
import { firstScheduledTime, scheduledTime, taskReminderKind } from './reminders'
import { timing } from './importantDays'
import { isCheckinActive } from './checkin'
import { getPlanMeta } from './meta'
import { dateToDayNumber } from '../date'

export interface PushTaskTarget {
  projectId: string
  stageId: string
  taskId: string
}

export interface PushSubscriptionPayload {
  endpoint: string
  expirationTime: number | null
  keys: { p256dh: string; auth: string }
}

export type PushReminderKind = 'overdue' | 'due-today' | 'important' | 'due-soon'

export interface PageReminder {
  kind: 'daily-plan' | 'checkin' | 'important-day'
  taskId: string
  dedupeKey: string
  body: string
  target: { page: 'schedule' | 'checkin' | 'important-days' }
  slot?: string
}

export type PushReminder = PageReminder | TaskReminder

export interface TaskReminder {
  kind: PushReminderKind
  projectId: string
  stageId: string
  taskId: string
  projectTitle: string
  stageTitle: string
  taskTitle: string
  dueDate: string
  priority: Priority
  dedupeKey: string
  target: PushTaskTarget
}

export interface PushNotificationPayload {
  type: 'task-reminder'
  title: string
  body: string
  tag: string
  reminderKey: string
  data: PushReminder['target']
}

export type PushPermission = NotificationPermission | 'unsupported'

export const PUSH_QUERY_KEYS = ['push', 'pushProject', 'pushStage', 'pushTask'] as const
export const PUSH_OWNER_KEY = 'planflow-push-owner-v1'
export const PUSH_REVOKE_KEY = 'planflow-push-revoke-v1'
export const PUSH_CONSENT_VERSION = '2026-12-07'
export const SEPARATE_PUSH_CONSENT = '2026-12-17-separate'
const SERVICE_WORKER_TIMEOUT_MS = 8000

const PUSH_QUERY_PARAM = {
  projectId: 'pushProject',
  stageId: 'pushStage',
  taskId: 'pushTask',
} as const

export function urlBase64ToUint8Array(value: string): Uint8Array {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  const padding = '='.repeat((4 - normalized.length % 4) % 4)
  const decoded = atob(normalized + padding)
  const bytes = new Uint8Array(decoded.length)
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index)
  return bytes
}

export function isValidVapidPublicKey(value: string): boolean {
  try {
    const bytes = urlBase64ToUint8Array(value)
    return bytes.byteLength === 65 && bytes[0] === 0x04
  } catch {
    return false
  }
}

export function isValidPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return true
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

function subscriptionKeyLength(value: string): number {
  try {
    return urlBase64ToUint8Array(value).byteLength
  } catch {
    return 0
  }
}

/** Validate the JSON shape returned by PushSubscription.toJSON(). */
export function parsePushSubscription(value: unknown): PushSubscriptionPayload | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const keys = record.keys
  if (!keys || typeof keys !== 'object') return null
  const keyRecord = keys as Record<string, unknown>
  if (typeof record.endpoint !== 'string' || !isValidPushEndpoint(record.endpoint)) return null
  if (typeof keyRecord.p256dh !== 'string' || typeof keyRecord.auth !== 'string') return null
  if (subscriptionKeyLength(keyRecord.p256dh) !== 65 || subscriptionKeyLength(keyRecord.auth) !== 16) return null
  const expirationTime = record.expirationTime === null || record.expirationTime === undefined
    ? null
    : typeof record.expirationTime === 'number' && Number.isFinite(record.expirationTime)
      ? record.expirationTime
      : null
  return {
    endpoint: record.endpoint,
    expirationTime,
    keys: { p256dh: keyRecord.p256dh, auth: keyRecord.auth },
  }
}

export function serializePushSubscription(subscription: PushSubscription): PushSubscriptionPayload | null {
  try {
    const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : subscription
    return parsePushSubscription(json)
  } catch {
    return null
  }
}

function applicationServerKeyBytes(
  value: ArrayBuffer | ArrayBufferView | null | undefined,
): Uint8Array | null {
  if (!value) return null
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return null
}

/** Compare the key a browser subscription was created with to the current VAPID key. */
export function pushSubscriptionMatchesVapidPublicKey(
  subscription: { options?: { applicationServerKey?: ArrayBuffer | ArrayBufferView | null } } | null | undefined,
  vapidPublicKey: string,
): boolean {
  let expected: Uint8Array
  try {
    expected = urlBase64ToUint8Array(vapidPublicKey)
  } catch {
    return false
  }
  if (expected.byteLength !== 65 || expected[0] !== 0x04) return false
  const actual = applicationServerKeyBytes(subscription?.options?.applicationServerKey)
  if (!actual || actual.byteLength !== expected.byteLength) return false
  for (let index = 0; index < expected.byteLength; index += 1) {
    if (actual[index] !== expected[index]) return false
  }
  return true
}

export interface BrowserPushSubscriptionState {
  subscription: PushSubscriptionPayload | null
  matchesVapidKey: boolean
}

/** Read the current subscription without changing it, including VAPID key compatibility. */
export async function getBrowserPushSubscriptionState(vapidPublicKey: string): Promise<BrowserPushSubscriptionState> {
  if (!isPushSupported()) return { subscription: null, matchesVapidKey: false }
  const registration = await withTimeout(navigator.serviceWorker.ready)
  const subscription = await registration.pushManager.getSubscription()
  return {
    subscription: subscription ? serializePushSubscription(subscription) : null,
    matchesVapidKey: pushSubscriptionMatchesVapidPublicKey(subscription, vapidPublicKey),
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs = SERVICE_WORKER_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Service Worker 未在预期时间内就绪')), timeoutMs)
    promise.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

export function isPushSupported(): boolean {
  return typeof window !== 'undefined'
    && typeof navigator !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

export function getPushPermission(): PushPermission {
  return isPushSupported() ? Notification.permission : 'unsupported'
}

export async function getBrowserPushSubscription(): Promise<PushSubscriptionPayload | null> {
  if (!isPushSupported()) return null
  const registration = await withTimeout(navigator.serviceWorker.ready)
  const subscription = await registration.pushManager.getSubscription()
  return subscription ? serializePushSubscription(subscription) : null
}

export async function subscribeBrowserPush(vapidPublicKey: string): Promise<PushSubscriptionPayload> {
  if (!isPushSupported()) throw new Error('当前浏览器或当前页面不支持 Web Push')
  if (!isValidVapidPublicKey(vapidPublicKey)) throw new Error('VAPID 公钥格式无效')
  const registration = await withTimeout(navigator.serviceWorker.ready)
  const existing = await registration.pushManager.getSubscription()
  if (existing) {
    const payload = serializePushSubscription(existing)
    if (payload && pushSubscriptionMatchesVapidPublicKey(existing, vapidPublicKey)) return payload
    try {
      const removed = await existing.unsubscribe()
      if (!removed) throw new Error('浏览器未确认旧订阅已取消')
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`旧 Push 订阅无法取消：${detail}`)
    }
  }
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  })
  const payload = serializePushSubscription(subscription)
  if (!payload || !pushSubscriptionMatchesVapidPublicKey(subscription, vapidPublicKey)) {
    await subscription.unsubscribe().catch(() => undefined)
    throw new Error('浏览器返回的 Push 订阅公钥无效')
  }
  return payload
}

export async function revokeBrowserPush(): Promise<string | null> {
  if (!isPushSupported()) return null
  const registration = await withTimeout(navigator.serviceWorker.ready)
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) return null
  const endpoint = subscription.endpoint
  await subscription.unsubscribe()
  return endpoint
}

export function readPushOwner(): string | null {
  if (typeof localStorage === 'undefined') return null
  try {
    return localStorage.getItem(PUSH_OWNER_KEY)
  } catch {
    return null
  }
}

export function rememberPushOwner(userId: string) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(PUSH_OWNER_KEY, userId)
  } catch {
    // The subscription still works when local storage is unavailable.
  }
}

export function clearPushOwner() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(PUSH_OWNER_KEY)
  } catch {
    // Ignore storage failures.
  }
}

export interface PendingPushRevoke {
  endpoint: string
  userId: string
}

/** Remember a failed unsubscribe so a later online/visible retry can finish it. */
export function queuePushRevoke(endpoint: string, userId: string) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(PUSH_REVOKE_KEY, JSON.stringify({ endpoint, userId }))
  } catch {
    // Ignore storage failures.
  }
}

export function readPendingPushRevoke(): PendingPushRevoke | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(PUSH_REVOKE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as { endpoint?: unknown; userId?: unknown }
    if (typeof value.endpoint !== 'string' || typeof value.userId !== 'string') return null
    return { endpoint: value.endpoint, userId: value.userId }
  } catch {
    return null
  }
}

export function clearPendingPushRevoke() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(PUSH_REVOKE_KEY)
  } catch {
    // Ignore storage failures.
  }
}

export async function releaseBrowserPush(userId: string): Promise<{ endpoint: string | null; error: string | null }> {
  if (!isPushSupported()) {
    clearPushOwner()
    clearPendingPushRevoke()
    return { endpoint: null, error: null }
  }
  try {
    const registration = await withTimeout(navigator.serviceWorker.ready)
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) {
      clearPushOwner()
      clearPendingPushRevoke()
      return { endpoint: null, error: null }
    }
    const endpoint = subscription.endpoint
    try {
      await subscription.unsubscribe()
      clearPushOwner()
      clearPendingPushRevoke()
      return { endpoint, error: null }
    } catch (error) {
      queuePushRevoke(endpoint, userId)
      return { endpoint, error: error instanceof Error ? error.message : String(error) }
    }
  } catch (error) {
    return { endpoint: null, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function retryPendingPushRevoke(): Promise<boolean> {
  const pending = readPendingPushRevoke()
  if (!pending || !isPushSupported()) return false
  try {
    const registration = await withTimeout(navigator.serviceWorker.ready)
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription || subscription.endpoint !== pending.endpoint) {
      if (readPushOwner() === pending.userId) clearPushOwner()
      clearPendingPushRevoke()
      return true
    }
    await subscription.unsubscribe()
    if (readPushOwner() === pending.userId) clearPushOwner()
    clearPendingPushRevoke()
    return true
  } catch {
    return false
  }
}

export function buildPushDeepLink(origin: string, target: PushTaskTarget): string {
  const url = new URL('/', origin)
  url.searchParams.set('push', '1')
  url.searchParams.set(PUSH_QUERY_PARAM.projectId, target.projectId)
  url.searchParams.set(PUSH_QUERY_PARAM.stageId, target.stageId)
  url.searchParams.set(PUSH_QUERY_PARAM.taskId, target.taskId)
  url.hash = 'projects'
  return url.toString()
}

export function parsePushTarget(search: string): PushTaskTarget | null {
  try {
    const params = new URLSearchParams(search)
    const projectId = params.get(PUSH_QUERY_PARAM.projectId)?.trim()
    const stageId = params.get(PUSH_QUERY_PARAM.stageId)?.trim()
    const taskId = params.get(PUSH_QUERY_PARAM.taskId)?.trim()
    if (!projectId || !stageId || !taskId) return null
    return { projectId, stageId, taskId }
  } catch {
    return null
  }
}

export function stripPushQuery(url: string): string {
  const next = new URL(url)
  for (const key of PUSH_QUERY_KEYS) next.searchParams.delete(key)
  return `${next.pathname}${next.search}${next.hash}`
}

export function parsePushTargetMessage(value: unknown): PushTaskTarget | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.type !== 'PLANFLOW_OPEN_TASK') return null
  if (typeof record.projectId !== 'string' || typeof record.stageId !== 'string' || typeof record.taskId !== 'string') return null
  return { projectId: record.projectId, stageId: record.stageId, taskId: record.taskId }
}

export interface CollectPushReminderOptions {
  ownerKey?: string
  importantWindowDays?: number
  pagesOnly?: boolean
  localTime?: string
  fallbackTime?: string
}

export function collectPushReminders(
  projects: Project[],
  today: string,
  options: CollectPushReminderOptions = {},
): PushReminder[] {
  const todayNumber = dateToDayNumber(today)
  if (todayNumber === null) return []
  const meta = getPlanMeta(projects)
  const settings = meta.reminderSettings
  const ready = (time: string) => !options.localTime || options.localTime >= scheduledTime(time)
  const tasksReady = !options.pagesOnly && ready(settings?.taskReminderTime ?? options.fallbackTime ?? '09:00')
  const scheduled = new Map<string, { time: string; title: string }>()
  const ownerKey = options.ownerKey ?? 'local'
  const reminders: TaskReminder[] = []
  for (const project of projects) {
    if (!tasksReady && !settings?.dailyPlanEnabled) break
    if (project.isSystem || project.isTemplate || project.status === 'archived') continue
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        if (task.status === 'done' || task.reminderEnabled === false) continue
        const dueDate = task.dueDate?.slice(0, 10) || ''
        if (settings?.dailyPlanEnabled) {
          const time = firstScheduledTime(task, today)
          if (time) scheduled.set(task.id, { time, title: task.title })
        }
        if (!tasksReady) continue
        const kind = taskReminderKind(task, today, settings, options.importantWindowDays ?? 3)
        if (!kind) continue
        reminders.push({
          kind,
          projectId: project.id,
          stageId: stage.id,
          taskId: task.id,
          projectTitle: project.title,
          stageTitle: stage.title,
          taskTitle: task.title,
          dueDate,
          priority: task.priority,
          dedupeKey: `${ownerKey}:${task.id}:${today}:${kind}`,
          target: { projectId: project.id, stageId: stage.id, taskId: task.id },
        })
      }
    }
  }
  const rank: Record<PushReminderKind, number> = { overdue: 0, 'due-today': 1, important: 2, 'due-soon': 3 }
  const pages: PageReminder[] = []
  // In-app day alerts already open the specific detail dialog.
  if (tasksReady) for (const day of meta.importantDays ?? []) {
    if (day.archived || !day.pushEnabled) continue
    const { reminder } = timing(day, today)
    if (reminder) pages.push({
      kind: 'important-day', taskId: day.id, target: { page: 'important-days' },
      dedupeKey: `${ownerKey}:important-day:${day.id}:${today}`,
      body: `${day.title.slice(0,80)} · ${reminder}`,
    })
  }
  if (settings?.dailyPlanEnabled && scheduled.size && ready(settings.dailyPlanTime)) {
    const entries = [...scheduled.values()].sort((a,b) => a.time.localeCompare(b.time))
    const preview = entries.slice(0,3).map(item => `${item.time} ${item.title.slice(0,28)}`).join('、')
    pages.push({ kind: 'daily-plan', taskId: 'daily-plan', target: { page: 'schedule' },
      dedupeKey: `${ownerKey}:daily-plan:${today}`,
      body: `今天有 ${scheduled.size} 项安排：${preview}${entries.length > 3 ? '…' : ''}` })
  }
  const checked = new Set(meta.checkinRecords.filter(record => record.date === today).map(record => record.taskId))
  for (const task of meta.checkinTasks) {
    if (!task.reminderEnabled || checked.has(task.id) || !isCheckinActive(task, today) || !ready(task.reminderTime ?? '09:00')) continue
    const slot = task.reminderRescheduledAt?.startsWith(today + 'T') ? task.reminderRescheduledAt.slice(11) : undefined
    pages.push({ kind: 'checkin', taskId: task.id, target: { page: 'checkin' }, slot,
      dedupeKey: `${ownerKey}:checkin:${task.id}:${today}:${slot ?? ''}`, body: `今天还没打卡：${task.title}` })
  }
  return [...pages, ...reminders.sort((a, b) => rank[a.kind] - rank[b.kind] || a.dueDate.localeCompare(b.dueDate))]
}

export function buildPushMessage(reminder: PushReminder): PushNotificationPayload {
  if ('body' in reminder) return {
    type: 'task-reminder', title: reminder.kind === 'important-day' ? '重要日提醒' : reminder.kind === 'checkin' ? '打卡提醒' : '今日计划',
    body: reminder.body, tag: `planflow-${reminder.kind}-${reminder.taskId}`,
    reminderKey: reminder.dedupeKey, data: reminder.target,
  }
  const due = reminder.dueDate ? `截止 ${reminder.dueDate}` : '无截止日期'
  const body = reminder.kind === 'due-soon'
    ? `即将到期：${reminder.taskTitle} · ${reminder.projectTitle}（${due}）`
    : reminder.kind === 'overdue'
    ? `已逾期：${reminder.taskTitle} · ${reminder.projectTitle}（${due}）`
    : reminder.kind === 'due-today'
      ? `今天到期：${reminder.taskTitle} · ${reminder.projectTitle}`
      : `重要任务：${reminder.taskTitle} · ${reminder.projectTitle}（${due}）`
  return {
    type: 'task-reminder',
    title: 'PlanFlow 提醒',
    body,
    tag: `planflow-task-${reminder.taskId}`,
    reminderKey: reminder.dedupeKey,
    data: reminder.target,
  }
}

export interface ReminderReceipt {
  task_id: string
  kind: string
  local_date: string
  status: 'sent' | 'pending' | 'failed' | 'invalid'
}

// Keep the real delivery date for diagnostics. Scope advance notices by deadline
// and only give an explicitly rescheduled check-in a second key for that day.
export function deliveryTaskId(item: PushReminder) {
  if (item.kind === 'due-soon') return JSON.stringify([item.taskId, item.dueDate])
  if (item.kind === 'checkin' && item.slot) return JSON.stringify([item.taskId, item.slot])
  return item.taskId
}

export function findReceipt(rows: ReminderReceipt[], item: PushReminder, day: string) {
  const key = deliveryTaskId(item)
  return rows.find(row => {
    if (row.kind !== item.kind || row.local_date > day) return false
    if (item.kind === 'checkin' && !item.slot && row.local_date === day
      && row.task_id.startsWith('[' + JSON.stringify(item.taskId) + ',')) return true
    if (item.kind !== 'due-soon') return row.task_id === key && row.local_date === day
    if (row.status === 'failed' && row.local_date !== day) return false
    // Previous clients stored only the task id on the exact advance date.
    return row.task_id === key || row.task_id === item.taskId
  })
}
