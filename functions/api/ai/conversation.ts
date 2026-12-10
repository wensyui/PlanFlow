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

const OPERATION_STATES = new Set(['pending', 'applied', 'cancelled', 'expired', 'failed'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', `${label}格式无效`)
  const text = value.trim()
  if (!text || text.length > max) throw new HttpError(400, 'invalid_request', `${label}无效`)
  return text
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON')
  }
  if (!isPlainObject(value)) throw new HttpError(400, 'invalid_request', '请求体必须是对象')
  return value
}

async function patchOperationState(
  context: PagesContext,
  userId: string,
  store: AiAdminStore,
): Promise<Response> {
  const body = await readBody(context.request)
  for (const key of Object.keys(body)) {
    if (!['messageId', 'operationId', 'state', 'resultId'].includes(key)) {
      throw new HttpError(400, 'invalid_request', '请求体包含不支持的字段')
    }
  }
  const messageId = readText(body.messageId, 'messageId', 80)
  const operationId = readText(body.operationId, 'operationId', 80)
  const state = readText(body.state, 'state', 20)
  if (!OPERATION_STATES.has(state)) throw new HttpError(400, 'invalid_request', '操作状态无效')
  const resultId = body.resultId === undefined || body.resultId === null
    ? null
    : readText(body.resultId, 'resultId', 200)

  const row = await store.getChatMessage(userId, messageId)
  if (!row || row.role !== 'assistant') throw new HttpError(404, 'ai_message_not_found', 'AI 消息不存在')
  const operation = row.operation
  if (!isPlainObject(operation) || operation.proposalId !== operationId) {
    throw new HttpError(409, 'ai_operation_mismatch', '操作候选与消息不匹配')
  }
  if (operation.state === 'applied' && state !== 'applied') {
    throw new HttpError(409, 'ai_operation_final', '该操作已应用，不能回退状态')
  }
  if (operation.state === 'cancelled' && state === 'applied') {
    throw new HttpError(409, 'ai_operation_final', '该操作已取消，不能继续应用')
  }
  const appliedAt = state === 'applied'
    ? (typeof operation.appliedAt === 'string' ? operation.appliedAt : new Date().toISOString())
    : operation.appliedAt ?? null
  const next = {
    ...operation,
    state,
    appliedAt,
    ...(resultId ? { resultId } : {}),
    updatedAt: new Date().toISOString(),
  }
  const updated = await store.updateChatOperation(userId, messageId, next)
  if (!updated) throw new HttpError(404, 'ai_message_not_found', 'AI 消息不存在')
  return json({ messageId, operationId, state, appliedAt })
}

export async function handleConversation(context: PagesContext): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'GET, PATCH, DELETE, OPTIONS' } })
  }
  if (request.method !== 'GET' && request.method !== 'PATCH' && request.method !== 'DELETE') {
    return methodNotAllowed(['GET', 'PATCH', 'DELETE', 'OPTIONS'])
  }
  const auth = await authenticate(request, env)
  if (!aiChatEnabled(env)) throw new HttpError(503, 'ai_chat_disabled', 'AI 聊天暂未启用')
  const store = new AiAdminStore(env, crypto.randomUUID())

  if (request.method === 'PATCH') {
    checkRateLimit(`ai-operation-state:${auth.userId}`, 60, 60_000)
    return await patchOperationState(context, auth.userId, store)
  }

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
