import { authenticate } from '../../../../_lib/auth'
import { checkRateLimit } from '../../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../../../_lib/http'
import { createAiConfigDependencies } from '../../../../_lib/ai/routeDeps'
import { setDefaultProviderConfig, type AiConfigDependencies } from '../../../../_lib/ai/configService'
import type { PagesContext } from '../../../../_lib/types'

export async function handleDefaultConfig(
  context: PagesContext,
  dependencies?: AiConfigDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
  const auth = await authenticate(request, env)
  checkRateLimit(`ai-config:${auth.userId}`, 60, 60_000)
  const id = context.params?.id
  if (typeof id !== 'string' || !id) return json({ error: '缺少配置 ID', code: 'invalid_request' }, 400)
  const deps = dependencies ?? createAiConfigDependencies(env, getRequestId(request))
  return json({ config: await setDefaultProviderConfig(auth.userId, id, deps) })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleDefaultConfig(context)
  } catch (error) {
    return errorResponse(error)
  }
}
