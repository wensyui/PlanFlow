import { officialDeepSeek } from '../../../../src/lib/ai/deepseekRates'
import { refreshRates } from '../../../_lib/ai/officialRates'
import { AiAdminStore } from '../../../_lib/ai/store'
import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { createAiConfigDependencies } from '../../../_lib/ai/routeDeps'
import { createProviderConfig, listProviderConfigs, type AiConfigDependencies, type AiConfigInput } from '../../../_lib/ai/configService'
import type { PagesContext } from '../../../_lib/types'

export async function handleConfigs(
  context: PagesContext,
  dependencies?: AiConfigDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, POST, OPTIONS' } })
  if (request.method !== 'GET' && request.method !== 'POST') return methodNotAllowed(['GET', 'POST', 'OPTIONS'])
  const auth = await authenticate(request, env)
  checkRateLimit(`ai-config:${auth.userId}`, 60, 60_000)
  const deps = dependencies ?? createAiConfigDependencies(env, getRequestId(request))
  if (request.method === 'GET') {
    return json({ configs: await listProviderConfigs(auth.userId, deps) })
  }
  const body = await readJson<AiConfigInput>(request, 64 * 1024)
  const config=await createProviderConfig(auth.userId,body,deps)
  if(!dependencies&&officialDeepSeek(config.baseUrl)){
    context.waitUntil?.(refreshRates(new AiAdminStore(env)).catch(()=>null))
  }
  return json({config},201)
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleConfigs(context)
  } catch (error) {
    return errorResponse(error)
  }
}
