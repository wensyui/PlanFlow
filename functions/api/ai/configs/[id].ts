import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { createAiConfigDependencies } from '../../../_lib/ai/routeDeps'
import {
  deleteProviderConfig,
  getProviderConfig,
  updateProviderConfig,
  type AiConfigDependencies,
  type AiConfigInput,
} from '../../../_lib/ai/configService'
import type { PagesContext } from '../../../_lib/types'

function configId(context: PagesContext): string {
  const id = context.params?.id
  return typeof id === 'string' ? id : ''
}

export async function handleConfig(
  context: PagesContext,
  dependencies?: AiConfigDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, PATCH, DELETE, OPTIONS' } })
  if (!['GET', 'PATCH', 'DELETE'].includes(request.method)) return methodNotAllowed(['GET', 'PATCH', 'DELETE', 'OPTIONS'])
  const auth = await authenticate(request, env)
  checkRateLimit(`ai-config:${auth.userId}`, 60, 60_000)
  const id = configId(context)
  if (!id) return json({ error: '缺少配置 ID', code: 'invalid_request' }, 400)
  const deps = dependencies ?? createAiConfigDependencies(env, getRequestId(request))
  if (request.method === 'GET') return json({ config: await getProviderConfig(auth.userId, id, deps) })
  if (request.method === 'DELETE') return json(await deleteProviderConfig(auth.userId, id, deps))
  const body = await readJson<AiConfigInput>(request, 64 * 1024)
  return json({ config: await updateProviderConfig(auth.userId, id, body, deps) })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleConfig(context)
  } catch (error) {
    return errorResponse(error)
  }
}
