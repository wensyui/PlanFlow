import type { ReminderReceipt, PushSubscriptionPayload } from './webPush'

export interface PushSubscribeRequest {
  subscription: PushSubscriptionPayload
  vapidPublicKey?: string
  userAgent?: string
  timezone?: string
  consentVersion: string
}

export interface PushApiOptions {
  apiBase?: string
  fetcher?: typeof fetch
}

export class PushApiError extends Error {
  status: number
  code: string | null

  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = 'PushApiError'
    this.status = status
    this.code = code
  }
}

function apiUrl(base: string | undefined, path: string): string {
  const root = (base || '/api/push').replace(/\/+$/, '')
  return `${root}${path}`
}

async function readError(response: Response): Promise<PushApiError> {
  let message = `推送接口请求失败（${response.status}）`
  let code: string | null = null
  try {
    const body = await response.text()
    if (body) {
      try {
        const parsed = JSON.parse(body) as { error?: unknown; code?: unknown; message?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim()) message = parsed.error
        else if (typeof parsed.message === 'string' && parsed.message.trim()) message = parsed.message
        if (typeof parsed.code === 'string') code = parsed.code
      } catch {
        message = body.slice(0, 200)
      }
    }
  } catch {
    // Keep the status-based message.
  }
  return new PushApiError(message, response.status, code)
}

async function request(
  url: string,
  accessToken: string,
  options: PushApiOptions,
  init: RequestInit,
): Promise<Response> {
  if (!accessToken.trim()) throw new PushApiError('需要登录云端账号后才能管理系统通知', 401, 'missing_token')
  const fetcher = options.fetcher ?? fetch
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${accessToken}`)
  let response: Response
  try {
    response = await fetcher(url, {
      ...init,
      credentials: 'same-origin',
      headers,
    })
  } catch (error) {
    throw new PushApiError(error instanceof Error ? error.message : '网络请求失败', 0, 'network_error')
  }
  if (!response.ok) throw await readError(response)
  return response
}

async function requestVoid(
  url: string,
  accessToken: string,
  options: PushApiOptions,
  init: RequestInit,
): Promise<void> {
  await request(url, accessToken, options, init)
}

async function requestJson<T>(
  url: string,
  accessToken: string,
  options: PushApiOptions,
  init: RequestInit,
): Promise<T> {
  const response = await request(url, accessToken, options, init)
  try {
    return await response.json() as T
  } catch {
    throw new PushApiError('推送接口返回格式异常', response.status, 'invalid_response')
  }
}

export interface PushSubscriptionStatus {
  receipts?: ReminderReceipt[]
  configured: boolean
  current: { present: boolean; enabled: boolean; grouped?: boolean } | null
}

export async function getPushSubscriptionStatus(
  endpoint: string,
  accessToken: string,
  options: PushApiOptions = {},
): Promise<PushSubscriptionStatus> {
  if (!endpoint.trim()) throw new PushApiError('缺少 Push 订阅地址', 400, 'missing_endpoint')
  const url = `${apiUrl(options.apiBase, '/status')}?receipts=1&endpoint=${encodeURIComponent(endpoint)}`
  return requestJson<PushSubscriptionStatus>(url, accessToken, options, { method: 'GET' })
}

export interface PushTestResult {
  ok: boolean
  status: number
  invalid: boolean
  retryable: boolean
}

export async function sendTestPush(
  endpoint: string,
  accessToken: string,
  options: PushApiOptions = {},
): Promise<PushTestResult> {
  if (!endpoint.trim()) throw new PushApiError('缺少 Push 订阅地址', 400, 'missing_endpoint')
  return requestJson<PushTestResult>(apiUrl(options.apiBase, '/test'), accessToken, options, {
    method: 'POST',
    body: JSON.stringify({ endpoint }),
  })
}

export async function submitPushSubscription(
  request: PushSubscribeRequest,
  accessToken: string,
  options: PushApiOptions = {},
): Promise<void> {
  await requestVoid(apiUrl(options.apiBase, '/subscriptions'), accessToken, options, {
    method: 'POST',
    body: JSON.stringify(request),
  })
}

export async function removePushSubscription(
  endpoint: string,
  accessToken: string,
  options: PushApiOptions = {},
): Promise<void> {
  if (!endpoint.trim()) throw new PushApiError('缺少 Push 订阅地址', 400, 'missing_endpoint')
  await requestVoid(apiUrl(options.apiBase, '/subscriptions'), accessToken, options, {
    method: 'DELETE',
    body: JSON.stringify({ endpoint }),
  })
}
