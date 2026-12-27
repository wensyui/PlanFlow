import { authenticate } from '../../../_lib/auth'
import { checkRateLimit } from '../../../_lib/rateLimit'
import { HttpError, errorResponse, methodNotAllowed } from '../../../_lib/http'
import { utf8ByteLength } from '../../../../src/lib/ai/chatContextProtocol'
import {
  encodeAiChatSseEvent,
  type AiChatStreamEvent,
} from '../../../../src/lib/ai/chat/protocol'
import { aiChatEnabled, aiWriteEnabled } from '../../../_lib/ai/runtime'
import { createAiChatStreamDependencies } from '../../../_lib/ai/routeDeps'
import {
  AI_CHAT_STREAM_MAX_BODY_BYTES,
  runAiChatStream,
  type AiChatStreamDependencies,
  type AiChatStreamInput,
} from '../../../_lib/ai/chatStreamService'
import type { PagesContext } from '../../../_lib/types'

export const AI_CHAT_STREAM_RATE_LIMIT = 30
export const AI_CHAT_STREAM_RATE_WINDOW_MS = 60_000
export const AI_CHAT_STREAM_BURST_LIMIT = 10
export const AI_CHAT_STREAM_BURST_WINDOW_MS = 10_000

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'connection': 'keep-alive',
  'x-accel-buffering': 'no',
}

async function readStreamJson<T>(request: Request): Promise<T> {
  const raw = await request.text()
  if (utf8ByteLength(raw) > AI_CHAT_STREAM_MAX_BODY_BYTES) {
    throw new HttpError(413, 'body_too_large', '请求体过大')
  }
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON')
  }
}

function safeFailure(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  return new HttpError(500, 'internal_error', 'AI 流式请求失败')
}

/**
 * Pumps the async generator into a TransformStream. Client write failures are
 * swallowed so provider/usage/persistence cleanup still runs after disconnect.
 */
function streamResponse(
  context: PagesContext,
  userId: string,
  input: AiChatStreamInput,
  dependencies?: AiChatStreamDependencies,
): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const deps = dependencies ?? createAiChatStreamDependencies(
    context.env,
    crypto.randomUUID(),
    context.request.signal,
  )
  const run = async () => {
    try {
      // Flush the authenticated connection before conversation storage round trips.
      if (input.suggestedAction) await writer.write(new TextEncoder().encode(': ready\n\n'))
      for await (const event of runAiChatStream(userId, input, deps)) {
        try {
          await writer.write(encodeAiChatSseEvent(event.event, event.data))
        } catch {
          // The client is gone. Keep consuming so persistence/usage finish.
        }
      }
    } catch (error) {
      const failure = safeFailure(error)
      const event: AiChatStreamEvent = {
        event: 'error',
        data: {
          code: failure.code,
          message: failure.message,
          retryable: false,
          partial: false,
        },
      }
      try {
        await writer.write(encodeAiChatSseEvent(event.event, event.data))
      } catch {
        // Client already closed.
      }
    } finally {
      try { await writer.close() } catch { /* already closed */ }
    }
  }
  void run()
  return new Response(readable, { status: 200, headers: SSE_HEADERS })
}

export async function handleChatStream(
  context: PagesContext,
  dependencies?: AiChatStreamDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  }
  if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
  const auth = await authenticate(request, env)
  const chatEnabled = dependencies?.chatEnabled ?? aiChatEnabled(env)
  const writeEnabled = dependencies?.writeEnabled ?? aiWriteEnabled(env)
  if (!chatEnabled) throw new HttpError(503, 'ai_chat_disabled', 'AI 聊天暂未启用')
  checkRateLimit(`ai-chat-stream:minute:${auth.userId}`, AI_CHAT_STREAM_RATE_LIMIT, AI_CHAT_STREAM_RATE_WINDOW_MS)
  checkRateLimit(`ai-chat-stream:burst:${auth.userId}`, AI_CHAT_STREAM_BURST_LIMIT, AI_CHAT_STREAM_BURST_WINDOW_MS)
  const declaredLength = Number(request.headers.get('content-length') || '')
  if (Number.isFinite(declaredLength) && declaredLength > AI_CHAT_STREAM_MAX_BODY_BYTES) {
    throw new HttpError(413, 'body_too_large', '请求体过大')
  }
  const body = await readStreamJson<AiChatStreamInput>(request)
  return streamResponse(context, auth.userId, body, dependencies
    ? { ...dependencies, chatEnabled, writeEnabled }
    : undefined)
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleChatStream(context)
  } catch (error) {
    return errorResponse(error)
  }
}
