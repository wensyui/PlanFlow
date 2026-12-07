export class HttpError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  })
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return json({ error: error.message, code: error.code }, error.status)
  }
  const message = error instanceof Error ? error.message : '服务端内部错误'
  return json({ error: message, code: 'internal_error' }, 500)
}

export function methodNotAllowed(allowed: string[]): Response {
  return json({ error: '请求方法不允许', code: 'method_not_allowed' }, 405, { Allow: allowed.join(', ') })
}

export function getRequestId(request: Request): string {
  const provided = (request.headers.get('cf-ray') || request.headers.get('x-request-id') || '').trim()
  if (provided) return provided.slice(0, 128)
  try {
    return crypto.randomUUID()
  } catch {
    return 'unknown'
  }
}

export async function readJson<T>(request: Request, maxBytes = 16 * 1024): Promise<T> {
  const raw = await request.text()
  if (raw.length > maxBytes) throw new HttpError(413, 'body_too_large', '请求体过大')
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON')
  }
}

export function bearerToken(request: Request): string {
  const value = request.headers.get('authorization') || ''
  const match = /^Bearer\s+(.+)$/i.exec(value.trim())
  if (!match || match[1].length > 4096) throw new HttpError(401, 'missing_token', '缺少有效的登录凭证')
  return match[1]
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

export function requireEnv(value: string | undefined, name: string): string {
  if (!value || !value.trim()) throw new HttpError(503, 'missing_config', `服务端未配置 ${name}`)
  return value.trim()
}
