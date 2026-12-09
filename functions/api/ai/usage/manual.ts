import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { createManualUsage, type AiManualUsageInput } from '../../../_lib/ai/usageService'
import type { PagesContext } from '../../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
    if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-manual-usage:${auth.userId}`, 20, 60_000)
    const body = await readJson<AiManualUsageInput>(request, 32 * 1024)
    const store = new AiAdminStore(env, getRequestId(request))
    const result = await createManualUsage(auth.userId, body, store)
    return json(result, result.duplicate ? 200 : 201)
  } catch (error) {
    return errorResponse(error)
  }
}
