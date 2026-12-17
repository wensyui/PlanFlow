import { AiSsrfError, safeAiFetch } from '../ssrf'
import {
  AIProviderError,
  type AICompletionRequest,
  type AICompletionResult,
  type AIModelInfo,
  type AIProvider,
  type AIProviderConnection,
  type AIProviderUsage,
  type AIStreamChunk,
} from './types'

const MAX_MODELS = 500
const DEFAULT_TIMEOUT_MS = 15_000

function baseUrlOf(connection: AIProviderConnection): string {
  const value = connection.baseUrl.trim().replace(/\/+$/, '')
  if (!value) throw new AIProviderError('invalid_response', 'AI 服务 Base URL 为空')
  return value
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function parseModelItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  for (const key of ['data', 'models', 'result', 'items']) {
    if (Array.isArray(record[key])) return parseModelItems(record[key])
  }
  return []
}

function parseModels(value: unknown): AIModelInfo[] {
  const byId = new Map<string, AIModelInfo>()
  for (const item of parseModelItems(value)) {
    const id = typeof item === 'string'
      ? stringOrNull(item)
      : item && typeof item === 'object' && !Array.isArray(item)
        ? stringOrNull((item as Record<string, unknown>).id)
          || stringOrNull((item as Record<string, unknown>).model)
          || stringOrNull((item as Record<string, unknown>).name)
        : null
    if (!id) continue
    const record = item && typeof item === 'object' && !Array.isArray(item)
      ? item as Record<string, unknown>
      : null
    const name = stringOrNull(record?.name) || stringOrNull(record?.display_name) || undefined
    byId.set(id, { id, ...(name ? { name } : {}) })
    if (byId.size >= MAX_MODELS) break
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

function parseContent(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map(part => {
        if (typeof part === 'string') return part
        if (!part || typeof part !== 'object') return ''
        const record = part as Record<string, unknown>
        return typeof record.text === 'string' ? record.text : ''
      })
      .join('')
  }
  return ''
}

function parseUsage(value: unknown): AIProviderUsage {
  if (!value || typeof value !== 'object') {
    return {
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unknown',
    }
  }
  const usage = value as Record<string, unknown>
  const details = usage.prompt_tokens_details && typeof usage.prompt_tokens_details === 'object'
    ? usage.prompt_tokens_details as Record<string, unknown>
    : null
  const completionDetails = usage.completion_tokens_details && typeof usage.completion_tokens_details === 'object'
    ? usage.completion_tokens_details as Record<string, unknown>
    : null
  const inputTokens = numberOrNull(usage.prompt_tokens ?? usage.input_tokens)
  const outputTokens = numberOrNull(usage.completion_tokens ?? usage.output_tokens)
  const rawCached = numberOrNull(
    usage.prompt_cache_hit_tokens
      ?? usage.cached_input_tokens
      ?? usage.cache_read_input_tokens
      ?? details?.cached_tokens,
  )
  const cachedInputTokens = rawCached === null ? null : inputTokens === null ? rawCached : Math.min(rawCached, inputTokens)
  const reasoningTokens = numberOrNull(completionDetails?.reasoning_tokens ?? usage.reasoning_tokens)
  const providerTotal = numberOrNull(usage.total_tokens)
  const totalTokens = providerTotal ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null)
  const source: AIProviderUsage['source'] = [inputTokens, outputTokens, cachedInputTokens, totalTokens].some(item => item !== null)
    ? 'provider'
    : 'unknown'
  const result: AIProviderUsage = { inputTokens, cachedInputTokens, outputTokens, totalTokens, source }
  if (reasoningTokens !== null) result.reasoningTokens = reasoningTokens
  return result
}

function finishReason(value: unknown): AICompletionResult['finishReason'] {
  if (value === 'stop' || value === 'length' || value === 'content_filter') return value
  return 'unknown'
}

function httpError(status: number, modelList: boolean): AIProviderError {
  if (status === 401 || status === 403) return new AIProviderError('auth', 'AI 服务认证失败', status)
  if (status === 429) return new AIProviderError('rate_limit', 'AI 服务请求过于频繁', status, true)
  if (modelList && (status === 404 || status === 405)) {
    return new AIProviderError('unsupported_models', 'AI 服务不支持模型列表接口', status)
  }
  return new AIProviderError('upstream', 'AI 服务请求失败', status, status >= 500)
}

async function requestJson(
  url: string,
  init: RequestInit,
  connection: AIProviderConnection,
  externalSignal: AbortSignal | undefined,
  modelList: boolean,
): Promise<unknown> {
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1_000, connection.timeoutMs || DEFAULT_TIMEOUT_MS))
  const onAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const response = await safeAiFetch(url, { ...init, signal: controller.signal }, {
      ...connection.ssrf,
      fetcher: connection.fetcher,
      dnsFetcher: connection.dnsFetcher,
      resolver: connection.resolver,
      signal: controller.signal,
    })
    if (!response.ok) throw httpError(response.status, modelList)
    try {
      return await response.json()
    } catch {
      throw new AIProviderError('invalid_response', 'AI 服务返回了无效 JSON', response.status)
    }
  } catch (error) {
    if (error instanceof AIProviderError) throw error
    if (error instanceof AiSsrfError) {
      throw new AIProviderError('ssrf_blocked', 'AI 服务地址未通过安全校验', 400)
    }
    if (timedOut) throw new AIProviderError('timeout', 'AI 服务请求超时', null, true)
    if (externalSignal?.aborted) throw new AIProviderError('aborted', 'AI 服务请求已取消', null, false)
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AIProviderError('timeout', 'AI 服务请求超时', null, true)
    }
    throw new AIProviderError('upstream', 'AI 服务请求失败', null, true)
  } finally {
    clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', onAbort)
  }
}

function streamFailure(error: unknown, timedOut: boolean, externalSignal?: AbortSignal): AIProviderError {
  if (error instanceof AIProviderError) return error
  if (error instanceof AiSsrfError) return new AIProviderError('ssrf_blocked', 'AI 服务地址未通过安全校验', 400)
  if (timedOut) return new AIProviderError('timeout', 'AI 服务请求超时', null, true)
  if (externalSignal?.aborted) return new AIProviderError('aborted', 'AI 服务请求已取消', null, false)
  if (error instanceof Error && error.name === 'AbortError') {
    return new AIProviderError('timeout', 'AI 服务请求超时', null, true)
  }
  return new AIProviderError('upstream', 'AI 服务请求失败', null, true)
}

function parseStreamData(block: string): string | null {
  const data: string[] = []
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line.startsWith('data:')) continue
    let value = line.slice(5)
    if (value.startsWith(' ')) value = value.slice(1)
    data.push(value)
  }
  return data.length > 0 ? data.join('\n') : null
}

async function* streamCompletion(
  request: AICompletionRequest,
  connection: AIProviderConnection,
): AsyncGenerator<AIStreamChunk> {
  const base = baseUrlOf(connection)
  if (!connection.model.trim()) throw new AIProviderError('invalid_response', 'AI 服务未配置模型 ID')
  const body: Record<string, unknown> = {
    model: connection.model,
    messages: request.messages,
    temperature: request.temperature,
    max_tokens: request.maxOutputTokens,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (request.responseFormat === 'json') body.response_format = { type: 'json_object' }

  const controller = new AbortController()
  let timedOut = false
  const externalSignal = request.signal
  const onAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', onAbort, { once: true })
  }
  const headerTimeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1_000, connection.timeoutMs || DEFAULT_TIMEOUT_MS))

  let response: Response
  try {
    response = await safeAiFetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${connection.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    }, {
      ...connection.ssrf,
      fetcher: connection.fetcher,
      dnsFetcher: connection.dnsFetcher,
      resolver: connection.resolver,
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(headerTimeout)
    externalSignal?.removeEventListener('abort', onAbort)
    throw streamFailure(error, timedOut, externalSignal)
  }
  clearTimeout(headerTimeout)
  if (!response.ok) {
    externalSignal?.removeEventListener('abort', onAbort)
    throw httpError(response.status, false)
  }
  if (!response.body) {
    externalSignal?.removeEventListener('abort', onAbort)
    throw new AIProviderError('invalid_response', 'AI 服务未返回流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let sawFinish = false
  let reportedModel:string|undefined
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const resetIdle = () => {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, Math.max(30_000, connection.timeoutMs || DEFAULT_TIMEOUT_MS))
  }
  resetIdle()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      resetIdle()
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf('\n\n')
        const raw = parseStreamData(block)
        if (!raw) continue
        if (raw.trim() === '[DONE]') {
          if (!sawFinish) {
            sawFinish = true
            yield { type: 'finish', reason: 'unknown' }
          }
          return
        }
        let payload: unknown
        try {
          payload = JSON.parse(raw)
        } catch {
          continue
        }
        if (!payload || typeof payload !== 'object') continue
        const record = payload as Record<string, unknown>
        const reported=stringOrNull(record.model)?.trim()
        if(reported&&reported.length<=200)reportedModel=reported
        const usage = record.usage
        if (usage && typeof usage === 'object') {
          const parsed = parseUsage(usage)
          if (parsed.source === 'provider') yield { type: 'usage', usage: parsed, ...(reportedModel?{model:reportedModel}:{}) }
        }
        const choices = Array.isArray(record.choices) ? record.choices : []
        const first = choices[0] && typeof choices[0] === 'object'
          ? choices[0] as Record<string, unknown>
          : null
        const delta = first?.delta && typeof first.delta === 'object'
          ? first.delta as Record<string, unknown>
          : null
        const reasoning = typeof delta?.reasoning_content === 'string'
          ? delta.reasoning_content
          : typeof delta?.reasoning === 'string'
            ? delta.reasoning
            : ''
        if (reasoning) yield { type: 'reasoning', delta: reasoning }
        const text = parseContent(delta?.content)
        if (text) yield { type: 'text', delta: text }
        if (!sawFinish && typeof first?.finish_reason === 'string') {
          sawFinish = true
          yield { type: 'finish', reason: finishReason(first.finish_reason) }
        }
      }
    }
    if (!sawFinish) yield { type: 'finish', reason: 'unknown' }
  } catch (error) {
    throw streamFailure(error, timedOut, externalSignal)
  } finally {
    if (idleTimer !== null) clearTimeout(idleTimer)
    externalSignal?.removeEventListener('abort', onAbort)
    try { await reader.cancel() } catch { /* stream already closed */ }
  }
}


export const openAiCompatibleProvider: AIProvider = {
  protocol: 'openai_compatible',

  async listModels(connection, signal): Promise<AIModelInfo[]> {
    const base = baseUrlOf(connection)
    const data = await requestJson(
      `${base}/models`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${connection.apiKey}`,
        },
      },
      connection,
      signal,
      true,
    )
    return parseModels(data)
  },

  async complete(request: AICompletionRequest, connection): Promise<AICompletionResult> {
    const base = baseUrlOf(connection)
    if (!connection.model.trim()) throw new AIProviderError('invalid_response', 'AI 服务未配置模型 ID')
    const body: Record<string, unknown> = {
      model: connection.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.maxOutputTokens,
    }
    if (request.tools?.length) body.tools = request.tools
    if (request.responseFormat === 'json') body.response_format = { type: 'json_object' }
    const data = await requestJson(
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${connection.apiKey}`,
        },
        body: JSON.stringify(body),
      },
      connection,
      request.signal,
      false,
    )
    if (!data || typeof data !== 'object') {
      throw new AIProviderError('invalid_response', 'AI 服务返回了无效响应')
    }
    const record = data as Record<string, unknown>
    const choices = Array.isArray(record.choices) ? record.choices : []
    const first = choices[0] && typeof choices[0] === 'object' ? choices[0] as Record<string, unknown> : null
    const message = first?.message && typeof first.message === 'object' ? first.message as Record<string, unknown> : null
    let text = parseContent(message?.content)
    if (request.tools?.length && Array.isArray(message?.tool_calls) && message.tool_calls.length) {
      // Malformed calls still carry billable usage. Let the runtime request a correction.
      try {
        const calls = message.tool_calls.map(call => ({
          name: call.function.name, args: JSON.parse(call.function.arguments),
        }))
        text = JSON.stringify({ type: 'tools', calls })
      } catch {
        text = '{}'
      }
    }
    if (!text.trim()) throw new AIProviderError('invalid_response', 'AI 服务未返回文本内容')
    return {
      text,
      model: stringOrNull(record.model) || connection.model,
      finishReason: finishReason(first?.finish_reason),
      providerRequestId: stringOrNull(record.id),
      usage: parseUsage(record.usage),
    }
  },

  stream(request: AICompletionRequest, connection: AIProviderConnection): AsyncIterable<AIStreamChunk> {
    return streamCompletion(request, connection)
  },
}
