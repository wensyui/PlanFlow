import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { listUsageEvents, type AiUsageEventFilters } from '../../../_lib/ai/usageService'
import type { PagesContext } from '../../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
    if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-usage-events:${auth.userId}`, 60, 60_000)
    const params = new URL(request.url).searchParams
    const filters: AiUsageEventFilters = {
      providerConfigId: params.get('providerConfigId') || undefined,
      model: params.get('model') || undefined,
      feature: params.get('feature') || undefined,
      from: params.get('from') || undefined,
      to: params.get('to') || undefined,
      limit: params.get('limit') || undefined,
      offset: params.get('offset') || undefined,
    }
    const store = new AiAdminStore(env, getRequestId(request))
    return json(await listUsageEvents(auth.userId, filters, store))
  } catch (error) {
    return errorResponse(error)
  }
}
