export interface AiApiOptions {
  apiBase?: string
  fetcher?: typeof fetch
  timeoutMs?: number
}

export class AiApiError extends Error {
  status: number
  code: string | null

  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = 'AiApiError'
    this.status = status
    this.code = code
  }
}

function apiUrl(base: string | undefined, path: string): string {
  const root = (base || '/api/ai').replace(/\/+$/, '')
  return `${root}${path}`
}

async function readError(response: Response): Promise<AiApiError> {
  let message = `AI 请求失败（${response.status}）`
  let code: string | null = null
  try {
    const text = await response.text()
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: unknown; code?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim()) message = parsed.error
        if (typeof parsed.code === 'string' && parsed.code.trim()) code = parsed.code
      } catch {
        // Never expose raw provider/server bodies.
      }
    }
  } catch {
    // Keep the status-based message.
  }
  return new AiApiError(message, response.status, code)
}

export async function aiRequestJson<T>(
  path: string,
  accessToken: string,
  options: AiApiOptions = {},
  init: RequestInit = {},
): Promise<T> {
  if (!accessToken.trim()) throw new AiApiError('需要登录云端账号', 401, 'missing_token')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25_000)
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${accessToken}`)
  const cancel = () => controller.abort()
  if (init.signal?.aborted) cancel()
  init.signal?.addEventListener('abort', cancel)
  try {
    const response = await (options.fetcher ?? fetch)(apiUrl(options.apiBase, path), {
      ...init,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    })
    if (!response.ok) throw await readError(response)
    return await response.json() as T
  } catch (error) {
    if (init.signal?.aborted) throw new AiApiError('请求已取消', 0, 'aborted')
    if (controller.signal.aborted) throw new AiApiError('AI 请求超时', 0, 'timeout')
    if (error instanceof AiApiError || error instanceof SyntaxError) throw error
    throw new AiApiError(error instanceof Error ? error.message : '网络请求失败', 0, 'network_error')
  } finally {
    init.signal?.removeEventListener('abort', cancel)
    clearTimeout(timer)
  }
}
