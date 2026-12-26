import { AiApiError, type AiApiOptions } from '../apiClient'
import {
  AiChatSseParser,
  type AiChatFeature,
  type AiChatStreamEvent,
} from './protocol'
import type { AiChatContextPayload } from '../chatContextProtocol'

export interface StreamAiChatOptions extends AiApiOptions {
  providerConfigId?: string
  model?: string
  feature?: AiChatFeature
  timeZone?: string
  appliedCheckinId?: string
  taskDestination?: { projectId: string; stageId: string; expand?: boolean }
  suggestedAction?: import('../actions/protocol').AiActionProposal | import('../actions/protocol').TaskBatch
  reviseCheckin?: string
  planStep?: 'subject' | 'hours' | 'duration' | 'start'
  clientMessageId?: string
  maxOutputTokens?: number
  signal?: AbortSignal
  onEvent: (event: AiChatStreamEvent) => void
}

function apiUrl(base: string | undefined, path: string): string {
  const root = (base || '/api/ai').replace(/\/+$/, '')
  return `${root}${path}`
}

function newClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

async function readError(response: Response): Promise<AiApiError> {
  let message = `AI 请求失败（${response.status}）`
  let code: string | null = null
  try {
    const text = await response.text()
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: unknown; code?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim()) message = parsed.error
        if (typeof parsed.code === 'string' && parsed.code.trim()) code = parsed.code
      } catch {
        // Never expose raw provider/server bodies.
      }
    }
  } catch {
    // Keep the status-based message.
  }
  return new AiApiError(message, response.status, code)
}

/**
 * POSTs one chat turn and dispatches parsed SSE events in order. The caller
 * owns cancellation and must ignore late events after aborting.
 */
export async function streamAiChat(
  accessToken: string,
  question: string,
  context: AiChatContextPayload | null,
  options: StreamAiChatOptions,
): Promise<void> {
  if (!accessToken.trim()) throw new AiApiError('需要登录云端账号', 401, 'missing_token')
  const text = typeof question === 'string' ? question.trim() : ''
  if (!text) throw new AiApiError('问题不能为空', 400, 'invalid_request')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000)
  const external = options.signal
  const onAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onAbort, { once: true })
  }
  const body: Record<string, unknown> = {
    question: text,
    clientMessageId: options.clientMessageId || newClientMessageId(),
    feature: options.feature ?? 'query',
    timeZone: options.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }
  if (options.appliedCheckinId) body.appliedCheckinId = options.appliedCheckinId
  if (options.taskDestination) body.taskDestination = options.taskDestination
  if (options.suggestedAction) body.suggestedAction = options.suggestedAction
  if (options.reviseCheckin) body.reviseCheckin = options.reviseCheckin
  if (options.planStep) body.planStep = options.planStep
  if (context) body.context = context
  if (options.providerConfigId) body.providerConfigId = options.providerConfigId
  if (options.model) body.model = options.model
  if (options.maxOutputTokens) body.maxOutputTokens = options.maxOutputTokens

  let response: Response
  try {
    response = await (options.fetcher ?? fetch)(apiUrl(options.apiBase, '/chat/stream'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (external?.aborted) throw new AiApiError('生成已停止', 0, 'aborted')
    if (controller.signal.aborted) throw new AiApiError('AI 请求超时', 0, 'timeout')
    throw new AiApiError('无法连接 AI 服务，请检查网络后重试。', 0, 'network_error')
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw await readError(response)
  if (!response.body) throw new AiApiError('AI 服务未返回流式响应', 502, 'stream_unavailable')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = new AiChatSseParser()
  let terminal = false
  const idle=()=>setTimeout(()=>controller.abort(),options.timeoutMs??30000)
  let stalled=idle()
  try {
    while (true) {
      const { done, value } = await reader.read()
      clearTimeout(stalled)
      if (done) break
      stalled=idle()
      const chunk = decoder.decode(value, { stream: true })
      for (const event of parser.push(chunk)) {
        if (event.event === 'done' || event.event === 'error') terminal = true
        options.onEvent(event)
      }
    }
    for (const event of parser.flush()) {
      if (event.event === 'done' || event.event === 'error') terminal = true
      options.onEvent(event)
    }
  } catch (error) {
    if (external?.aborted) throw new AiApiError('生成已停止', 0, 'aborted')
    if (controller.signal.aborted) throw new AiApiError('流式响应超时',0,'stream_timeout')
    if (error instanceof AiApiError) throw error
    throw new AiApiError('流式连接中断，回答可能不完整', 0, 'stream_incomplete')
  } finally {
    clearTimeout(stalled)
    external?.removeEventListener('abort', onAbort)
    try { await reader.cancel() } catch { /* already closed */ }
  }
  if (!terminal && !external?.aborted) {
    throw new AiApiError('流式连接已结束，但没有收到完成事件', 0, 'stream_incomplete')
  }
}
