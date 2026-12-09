import { authenticate } from '../../_lib/auth'
import { checkRateLimit } from '../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../_lib/http'
import { AiAdminStore } from '../../_lib/ai/store'
import { createPricing, listPricing, updatePricing, type AiPricingInput, type AiPricingUpdateInput } from '../../_lib/ai/pricingService'
import type { PagesContext } from '../../_lib/types'

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, POST, PATCH, OPTIONS' } })
    if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'PATCH') return methodNotAllowed(['GET', 'POST', 'PATCH', 'OPTIONS'])
    const auth = await authenticate(request, env)
    checkRateLimit(`ai-pricing:${auth.userId}`, 60, 60_000)
    const store = new AiAdminStore(env, getRequestId(request))
    if (request.method === 'GET') {
      const providerConfigId = new URL(request.url).searchParams.get('providerConfigId') || ''
      if (!providerConfigId) return json({ error: '缺少 Provider 配置 ID', code: 'invalid_request' }, 400)
      return json({ prices: await listPricing(auth.userId, providerConfigId, store) })
    }
    if (request.method === 'PATCH') {
      const body = await readJson<AiPricingUpdateInput>(request, 32 * 1024)
      return json({ price: await updatePricing(auth.userId, body, store) })
    }
    const body = await readJson<AiPricingInput>(request, 32 * 1024)
    return json({ price: await createPricing(auth.userId, body, store) }, 201)
  } catch (error) {
    return errorResponse(error)
  }
}
