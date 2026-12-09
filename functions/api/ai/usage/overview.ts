import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { usageOverview } from '../../../_lib/ai/usageService'
import type { PagesContext } from '../../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
    if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-usage-overview:${auth.userId}`, 60, 60_000)
    const timezone = new URL(request.url).searchParams.get('timezone') || 'UTC'
    const store = new AiAdminStore(env, getRequestId(request))
    return json(await usageOverview(auth.userId, timezone, store))
  } catch (error) {
    return errorResponse(error)
  }
}
