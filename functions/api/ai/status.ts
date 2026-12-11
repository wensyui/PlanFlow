import { authenticate } from '../../_lib/auth'
import { errorResponse, getRequestId, json, methodNotAllowed } from '../../_lib/http'
import { aiChatEnabled, aiWriteEnabled } from '../../_lib/ai/runtime'
import { supportedAiProtocols } from '../../_lib/ai/providers/registry'
import type { PagesContext } from '../../_lib/types'

export async function handleAiStatus(context: PagesContext): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, OPTIONS' } })
  if (request.method !== 'GET') return methodNotAllowed(['GET', 'OPTIONS'])
  await authenticate(request, env)
  return json({
    chatEnabled: aiChatEnabled(env),
    writeEnabled: aiWriteEnabled(env),
    protocols: supportedAiProtocols(),
    keyStorage: 'encrypted',
    requestId: getRequestId(request),
  })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleAiStatus(context)
  } catch (error) {
    return errorResponse(error)
  }
}
