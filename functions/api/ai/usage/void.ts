import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { voidManualUsage } from '../../../_lib/ai/usageService'
import type { PagesContext } from '../../../_lib/types'

interface VoidBody {
  id?: unknown
  reason?: unknown
}

/** Legacy endpoint: kept for older clients; current UI deletes manual rows instead. */
export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
    if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-void-usage:${auth.userId}`, 20, 60_000)
    const body = await readJson<VoidBody>(request, 8 * 1024)
    if (typeof body.id !== 'string' || !body.id) return json({ error: '缺少用量记录 ID', code: 'invalid_request' }, 400)
    const store = new AiAdminStore(env, getRequestId(request))
    return json({ event: await voidManualUsage(auth.userId, body.id, body.reason, store) })
  } catch (error) {
    return errorResponse(error)
  }
}
