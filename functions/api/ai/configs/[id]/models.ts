import { authenticate } from '../../../../_lib/auth'
import { checkRateLimit } from '../../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../../../_lib/http'
import { createAiConfigDependencies } from '../../../../_lib/ai/routeDeps'
import { listProviderModels, type AiConfigDependencies } from '../../../../_lib/ai/configService'
import type { PagesContext } from '../../../../_lib/types'

export async function handleConfigModels(
  context: PagesContext,
  dependencies?: AiConfigDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
  if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
  const auth = await authenticate(request, env)
  checkRateLimit(`ai-config-models:${auth.userId}`, 20, 60_000)
  const id = context.params?.id
  if (typeof id !== 'string' || !id) return json({ error: '缺少配置 ID', code: 'invalid_request' }, 400)
  const deps = dependencies ?? createAiConfigDependencies(env, getRequestId(request))
  return json({ models: await listProviderModels(auth.userId, id, deps) })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleConfigModels(context)
  } catch (error) {
    return errorResponse(error)
  }
}
