import { authenticate } from '../../_lib/auth'
import { checkRateLimit } from '../../_lib/rateLimit'
import { HttpError, errorResponse, json, methodNotAllowed } from '../../_lib/http'
import { AiAdminStore } from '../../_lib/ai/store'
import { aiChatEnabled } from '../../_lib/ai/runtime'
import type { AiChatMessageRow } from '../../_lib/ai/conversationTypes'
import type { PagesContext } from '../../_lib/types'

function messageDto(row: AiChatMessageRow) {
  return {
    id: row.id,
    role: row.role,
    status: row.status,
    feature: row.feature,
    content: row.content,
    operation: row.operation ?? null,
    usage: row.usage ?? null,
    model: row.model,
    requestId: row.request_id,
    clientMessageId: row.client_message_id,
    finishReason: row.finish_reason,
    errorCode: row.error_code,
    createdAt: row.created_at,
  }
}

export async function handleConversation(context: PagesContext): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'GET, DELETE, OPTIONS' } })
  }
  if (request.method !== 'GET' && request.method !== 'DELETE') {
    return methodNotAllowed(['GET', 'DELETE', 'OPTIONS'])
  }
  const auth = await authenticate(request, env)
  if (!aiChatEnabled(env)) throw new HttpError(503, 'ai_chat_disabled', 'AI 聊天暂未启用')
  const store = new AiAdminStore(env, crypto.randomUUID())

  if (request.method === 'DELETE') {
    checkRateLimit(`ai-chat-clear:${auth.userId}`, 10, 60_000)
    const generation = await store.clearChatConversation(auth.userId)
    if (generation === null) {
      return json({ cleared: true, generation: null, messages: [] })
    }
    return json({ cleared: true, generation, messages: [] })
  }

  const conversation = await store.getOrCreateConversation(auth.userId)
  const rows = await store.listRecentChatMessages(
    auth.userId,
    conversation.id,
    Number(conversation.generation),
    300,
  )
  return json({
    conversation: {
      id: conversation.id,
      generation: Number(conversation.generation),
      updatedAt: conversation.updated_at,
    },
    messages: rows.map(messageDto),
  })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleConversation(context)
  } catch (error) {
    return errorResponse(error)
  }
}
