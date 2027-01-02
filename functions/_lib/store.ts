import { HttpError } from './http'
import { supabaseAnonKey, supabaseServiceRoleKey, supabaseUrl } from './config'
import type { ReminderReceipt } from '../../src/lib/webPush'
import type { Env, FetchLike, PushDeliveryRow, PushSubscriptionRow } from './types'

type SubscriptionInsert = Pick<PushSubscriptionRow, 'user_id' | 'endpoint' | 'p256dh' | 'auth' | 'user_agent' | 'timezone' | 'consent_version'>
type DeliveryInsert = Pick<PushDeliveryRow, 'subscription_id' | 'user_id' | 'task_id' | 'kind' | 'local_date'> & { last_attempt_at?: string | null }
type FetchErrorCategory = 'abort' | 'timeout' | 'network' | 'unknown'

function fetchErrorName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : 'UnknownError'
}

function fetchErrorCategory(error: unknown): FetchErrorCategory {
  const name = fetchErrorName(error).toLowerCase()
  if (name === 'aborterror' || name.includes('abort')) return 'abort'
  if (name === 'timeouterror' || name.includes('timeout')) return 'timeout'
  return error instanceof TypeError ? 'network' : 'unknown'
}

function safeOrigin(base: string): string {
  try {
    return new URL(base).origin
  } catch {
    return 'invalid'
  }
}

function restPathWithoutQuery(path: string): string {
  const pathOnly = (path.split('?', 1)[0] || '').trim()
  return pathOnly.slice(0, 200) || 'unknown'
}

function sanitizeFetchErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message.toLowerCase() : ''
  if (!raw) return 'none'
  if (raw.includes('invalid url')) return 'invalid URL'
  if (raw.includes('illegal invocation')) return 'illegal invocation'
  if (raw.includes('network connection lost')) return 'network connection lost'
  if (raw.includes('fetch failed') || raw.includes('failed to fetch')) return 'fetch failed'
  if (raw.includes('abort')) return 'aborted'
  if (raw.includes('timeout') || raw.includes('timed out')) return 'timeout'
  return '[redacted]'
}

function logFetchFailure(
  requestId: string,
  base: string,
  path: string,
  method: string,
  error: unknown,
  fetcherIsGlobal: boolean,
): void {
  console.error('supabase_fetch_failed', {
    requestId,
    method,
    errorName: fetchErrorName(error),
    errorCategory: fetchErrorCategory(error),
    errorMessage: sanitizeFetchErrorMessage(error),
    supabaseOrigin: safeOrigin(base),
    restPath: restPathWithoutQuery(path),
    fetcherIsGlobal,
  })
}

export interface PushStore {
  findSubscriptionByEndpoint(endpoint: string): Promise<Pick<PushSubscriptionRow, 'id' | 'user_id' | 'enabled'> | null>
  findUserSubscriptionByEndpoint(endpoint: string, userId: string): Promise<Pick<PushSubscriptionRow, 'id' | 'enabled' | 'failure_count'> | null>
  getUserSubscriptionByEndpoint(endpoint: string, userId: string): Promise<Pick<PushSubscriptionRow, 'id' | 'endpoint' | 'p256dh' | 'auth' | 'enabled' | 'failure_count'> | null>
  insertSubscription(input: SubscriptionInsert): Promise<PushSubscriptionRow>
  updateSubscriptionByEndpoint(endpoint: string, userId: string, patch: Partial<PushSubscriptionRow>): Promise<void>
  deleteSubscriptionByEndpoint(endpoint: string, userId: string): Promise<void>
  listUserSubscriptions(userId: string): Promise<Array<Pick<PushSubscriptionRow, 'id' | 'user_agent' | 'timezone' | 'enabled' | 'created_at' | 'last_seen_at' | 'last_sent_at' | 'last_error' | 'failure_count' | 'consent_version' | 'user_id'>>>
  listEnabledSubscriptions(limit: number): Promise<PushSubscriptionRow[]>
  getProjects(userId: string): Promise<unknown[] | null>
  recentDeliveries(userId: string, subscriptionId: string, since: string): Promise<ReminderReceipt[]>
  getDelivery(subscriptionId: string, taskId: string, kind: string, localDate: string): Promise<PushDeliveryRow | null>
  insertDelivery(input: DeliveryInsert): Promise<PushDeliveryRow | null>
  claimRetry(row: PushDeliveryRow, at: string): Promise<PushDeliveryRow | null>
  updateDelivery(id: string, patch: Partial<PushDeliveryRow>): Promise<void>
  deleteSubscriptionById(id: string): Promise<void>
  incrementFailure(id: string, error: string): Promise<void>
}

export class SupabaseStore implements PushStore {
  private base: string
  private token: string
  private key: string
  private fetcher: FetchLike
  private requestId: string

  constructor(env: Env, token: string, private service = false, fetcher: FetchLike = fetch, requestId = '') {
    this.base = supabaseUrl(env)
    this.token = token
    this.key = service ? supabaseServiceRoleKey(env) : supabaseAnonKey(env)
    this.fetcher = fetcher
    this.requestId = requestId || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'unknown')
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('apikey', this.key)
    headers.set('Authorization', `Bearer ${this.token}`)
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    const method = (init.method || 'GET').toUpperCase()
    const fetcherIsGlobal = typeof globalThis.fetch === 'function' && this.fetcher === globalThis.fetch
    const fetcher = this.fetcher
    let response: Response
    try {
      response = await fetcher(`${this.base}/rest/v1/${path}`, { ...init, headers })
    } catch (error) {
      logFetchFailure(this.requestId, this.base, path, method, error, fetcherIsGlobal)
      throw new HttpError(503, 'database_unavailable', '数据库暂不可用')
    }
    return response
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.request(path, init)
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new HttpError(response.status, 'database_error', detail.slice(0, 200) || '数据库请求失败')
    }
    return await response.json() as T
  }

  async findSubscriptionByEndpoint(endpoint: string) {
    const rows = await this.requestJson<Array<Pick<PushSubscriptionRow, 'id' | 'user_id' | 'enabled'>>>(
      `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&select=id,user_id,enabled`,
    )
    return rows[0] ?? null
  }

  async findUserSubscriptionByEndpoint(endpoint: string, userId: string) {
    const rows = await this.requestJson<Array<Pick<PushSubscriptionRow, 'id' | 'enabled' | 'failure_count'>>>(
      `push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&endpoint=eq.${encodeURIComponent(endpoint)}&select=id,enabled,failure_count&limit=1`,
    )
    return rows[0] ?? null
  }

  async getUserSubscriptionByEndpoint(endpoint: string, userId: string) {
    const rows = await this.requestJson<Array<Pick<PushSubscriptionRow, 'id' | 'endpoint' | 'p256dh' | 'auth' | 'enabled' | 'failure_count'>>>(
      `push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&endpoint=eq.${encodeURIComponent(endpoint)}&select=id,endpoint,p256dh,auth,enabled,failure_count&limit=1`,
    )
    return rows[0] ?? null
  }

  async insertSubscription(input: SubscriptionInsert): Promise<PushSubscriptionRow> {
    const response = await this.request('push_subscriptions', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([input]),
    })
    if (response.status === 409) throw new HttpError(409, 'endpoint_in_use', '该 Push endpoint 已被其他账号占用')
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new HttpError(response.status, 'database_error', detail.slice(0, 200) || '订阅写入失败')
    }
    const rows = await response.json() as PushSubscriptionRow[]
    if (!rows[0]) throw new HttpError(500, 'database_error', '订阅写入返回为空')
    return rows[0]
  }

  async updateSubscriptionByEndpoint(endpoint: string, userId: string, patch: Partial<PushSubscriptionRow>): Promise<void> {
    const response = await this.request(
      `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    )
    if (!response.ok) throw new HttpError(response.status, 'database_error', '订阅更新失败')
  }

  async deleteSubscriptionByEndpoint(endpoint: string, userId: string): Promise<void> {
    const response = await this.request(
      `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    )
    if (!response.ok) throw new HttpError(response.status, 'database_error', '订阅删除失败')
  }

  async listUserSubscriptions(userId: string) {
    return await this.requestJson<Array<Pick<PushSubscriptionRow, 'id' | 'user_agent' | 'timezone' | 'enabled' | 'created_at' | 'last_seen_at' | 'last_sent_at' | 'last_error' | 'failure_count' | 'consent_version' | 'user_id'>>>(
      `push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=id,user_agent,timezone,enabled,created_at,last_seen_at,last_sent_at,last_error,user_id,failure_count,consent_version&order=created_at.asc`,
    )
  }

  async listEnabledSubscriptions(limit: number): Promise<PushSubscriptionRow[]> {
    return await this.requestJson<PushSubscriptionRow[]>(
      `push_subscriptions?enabled=eq.true&select=id,user_id,endpoint,p256dh,auth,user_agent,timezone,enabled,failure_count,last_sent_at,last_error,consent_version,created_at,last_seen_at&limit=${limit}`,
    )
  }

  async reminderDocument(userId:string, after:number) {
    const rows=await this.requestJson<Array<{version:number;projects:unknown[]}>>(
      `user_projects?user_id=eq.${encodeURIComponent(userId)}&version=gt.${after}&select=version,projects&limit=1`)
    return rows[0] ?? null
  }

  async getProjects(userId: string): Promise<unknown[] | null> {
    const rows = await this.requestJson<Array<{ projects?: unknown }>>(
      `user_projects?user_id=eq.${encodeURIComponent(userId)}&select=projects`,
    )
    const projects = rows[0]?.projects
    return Array.isArray(projects) ? projects : null
  }

  async recentDeliveries(userId: string, subscriptionId: string, since: string) {
    return this.requestJson<ReminderReceipt[]>(
      `push_deliveries?user_id=eq.${encodeURIComponent(userId)}&subscription_id=eq.${encodeURIComponent(subscriptionId)}&local_date=gte.${since}&select=task_id,kind,local_date,status&order=local_date.desc`,
    )
  }

  async getDelivery(subscriptionId: string, taskId: string, kind: string, localDate: string): Promise<PushDeliveryRow | null> {
    const rows = await this.requestJson<PushDeliveryRow[]>(
      `push_deliveries?subscription_id=eq.${encodeURIComponent(subscriptionId)}&task_id=eq.${encodeURIComponent(taskId)}&kind=eq.${encodeURIComponent(kind)}&local_date=eq.${encodeURIComponent(localDate)}&select=*`,
    )
    return rows[0] ?? null
  }

  async insertDelivery(input: DeliveryInsert): Promise<PushDeliveryRow | null> {
    const response = await this.request('push_deliveries', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([{ ...input, status: 'pending', last_attempt_at: input.last_attempt_at ?? null }]),
    })
    if (response.status === 409) return null
    if (!response.ok) throw new HttpError(response.status, 'database_error', '推送去重记录写入失败')
    const rows = await response.json() as PushDeliveryRow[]
    return rows[0] ?? null
  }

  async claimRetry(row: PushDeliveryRow, at: string): Promise<PushDeliveryRow | null> {
    const rows = await this.requestJson<PushDeliveryRow[]>(
      `push_deliveries?id=eq.${encodeURIComponent(row.id)}&status=eq.failed&attempts=eq.${row.attempts}&sent_at=is.null`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'pending', attempts: row.attempts + 1, last_attempt_at: at, next_attempt_at: null }),
      },
    )
    return rows[0] ?? null
  }

  async updateDelivery(id: string, patch: Partial<PushDeliveryRow>): Promise<void> {
    const response = await this.request(`push_deliveries?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    if (!response.ok) throw new HttpError(response.status, 'database_error', '推送状态更新失败')
  }

  async deleteSubscriptionById(id: string): Promise<void> {
    const response = await this.request(`push_subscriptions?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!response.ok) throw new HttpError(response.status, 'database_error', '失效订阅清理失败')
  }

  async incrementFailure(id: string, error: string): Promise<void> {
    const rows = await this.requestJson<Array<{ failure_count: number }>>(
      `push_subscriptions?id=eq.${encodeURIComponent(id)}&select=failure_count`,
    )
    const current = rows[0]?.failure_count ?? 0
    const failureCount = current + 1
    const response = await this.request(`push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ failure_count: failureCount, last_error: error.slice(0, 200), ...(failureCount >= 5 ? { enabled: false } : {}) }),
    })
    if (!response.ok) throw new HttpError(response.status, 'database_error', '订阅失败计数更新失败')
  }
}
