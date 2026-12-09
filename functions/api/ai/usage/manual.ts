import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { createManualUsage, deleteManualUsage, type AiManualUsageInput } from '../../../_lib/ai/usageService'
import type { PagesContext } from '../../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, DELETE, OPTIONS' } })
    if (request.method !== 'POST' && request.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-manual-usage:${auth.userId}`, 20, 60_000)
    const store = new AiAdminStore(env, getRequestId(request))
    if (request.method === 'DELETE') {
      const id = new URL(request.url).searchParams.get('id') || ''
      if (!id) return json({ error: '缺少用量记录 ID', code: 'invalid_request' }, 400)
      return json(await deleteManualUsage(auth.userId, id, store))
    }
    const body = await readJson<AiManualUsageInput>(request, 32 * 1024)
    const result = await createManualUsage(auth.userId, body, store)
    return json(result, result.duplicate ? 200 : 201)
  } catch (error) {
    return errorResponse(error)
  }
}
