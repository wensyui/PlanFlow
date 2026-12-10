import { AiApiError, aiRequestJson, type AiApiOptions } from './apiClient'
import type { AiChatContextPayload } from './chatContextProtocol'

export type AiChatRole = 'user' | 'assistant'

export interface AiChatMessage {
  role: AiChatRole
  content: string
}

export interface AiChatUsage {
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
}

export interface AiChatResponse {
  reply: string
  model: string
  finishReason: 'stop' | 'length' | 'content_filter' | 'unknown'
  usage: AiChatUsage
  requestId: string
  readOnly: true
  usageRecorded: boolean
}

export interface AiChatMutateResponse {
  mode: 'mutate'
  operation: unknown | null
  model: string
  finishReason: 'stop' | 'length' | 'content_filter' | 'unknown'
  usage: AiChatUsage
  requestId: string
  applied: false
  usageRecorded: boolean
}

export interface AiChatRequestOptions extends AiApiOptions {
  providerConfigId?: string
  model?: string
}

const MAX_MESSAGE_CHARS = 4_000
const MAX_MESSAGES = 20

/**
 * Sends user/assistant turns plus the client-built read-only context.
 * The server owns the system prompt and treats `context` as untrusted data.
 */
export async function sendAiChat(
  accessToken: string,
  messages: readonly AiChatMessage[],
  context: AiChatContextPayload | null,
  options: AiChatRequestOptions = {},
): Promise<AiChatResponse> {
  return await postChat<AiChatResponse>(accessToken, messages, context, 'query', options)
}

/**
 * Requests a single structured write candidate. The server validates the JSON
 * shape but never executes the operation; the client previews and confirms it.
 */
export async function proposeAiOperation(
  accessToken: string,
  messages: readonly AiChatMessage[],
  context: AiChatContextPayload | null,
  options: AiChatRequestOptions = {},
): Promise<AiChatMutateResponse> {
  return await postChat<AiChatMutateResponse>(accessToken, messages, context, 'mutate', options)
}

async function postChat<T>(
  accessToken: string,
  messages: readonly AiChatMessage[],
  context: AiChatContextPayload | null,
  feature: 'query' | 'mutate',
  options: AiChatRequestOptions,
): Promise<T> {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new AiApiError('消息数量无效', 400, 'invalid_request')
  }
  const safeMessages = messages.map(message => {
    if (message.role !== 'user' && message.role !== 'assistant') {
      throw new AiApiError('消息角色无效', 400, 'invalid_request')
    }
    const content = typeof message.content === 'string' ? message.content.trim() : ''
    if (!content || content.length > MAX_MESSAGE_CHARS) {
      throw new AiApiError('消息内容无效', 400, 'invalid_request')
    }
    return { role: message.role, content }
  })
  if (!safeMessages.some(message => message.role === 'user')) {
    throw new AiApiError('至少需要一条用户消息', 400, 'invalid_request')
  }
  const body: Record<string, unknown> = {
    messages: safeMessages,
    feature,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }
  if (context) body.context = context
  if (options.providerConfigId) body.providerConfigId = options.providerConfigId
  if (options.model) body.model = options.model
  return await aiRequestJson<T>('/chat', accessToken, options, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
