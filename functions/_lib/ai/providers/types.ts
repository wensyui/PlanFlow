import type { AiProtocol } from '../../../../src/lib/ai/types'
import type { AiHostResolver, AiSsrfOptions } from '../ssrf'

export interface AIMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AICompletionRequest {
  messages: AIMessage[]
  tools?: readonly unknown[]
  responseFormat: 'text' | 'json'
  maxOutputTokens: number
  temperature: number
  signal?: AbortSignal
}

export type AIStreamChunk =
  | { type: 'reasoning'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'usage'; usage: AIProviderUsage; model?:string }
  | { type: 'finish'; reason: AICompletionResult['finishReason'] }

export interface AIProviderUsage {
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  /** Thinking tokens are included in outputTokens by OpenAI-compatible APIs. */
  reasoningTokens?: number | null
  source: 'provider' | 'estimated' | 'unknown'
}

export interface AICompletionResult {
  text: string
  model: string
  finishReason: 'stop' | 'length' | 'content_filter' | 'unknown'
  providerRequestId: string | null
  usage: AIProviderUsage
}

export interface AIModelInfo {
  id: string
  name?: string
}

export interface AIProviderConnection {
  protocol: AiProtocol
  baseUrl: string
  apiKey: string
  model: string
  timeoutMs: number
  ssrf?: AiSsrfOptions
  fetcher?: typeof fetch
  dnsFetcher?: typeof fetch
  resolver?: AiHostResolver
}

export type AIProviderErrorCode =
  | 'timeout'
  | 'aborted'
  | 'auth'
  | 'rate_limit'
  | 'upstream'
  | 'invalid_response'
  | 'unsupported_models'
  | 'unsupported_protocol'
  | 'ssrf_blocked'

export class AIProviderError extends Error {
  code: AIProviderErrorCode
  status: number | null
  retryable: boolean
  providerCode: string | null

  constructor(
    code: AIProviderErrorCode,
    message: string,
    status: number | null = null,
    retryable = false,
    providerCode: string | null = null,
  ) {
    super(message)
    this.name = 'AIProviderError'
    this.code = code
    this.status = status
    this.retryable = retryable
    this.providerCode = providerCode
  }
}

export interface AIProvider {
  readonly protocol: AiProtocol
  listModels(connection: AIProviderConnection, signal?: AbortSignal): Promise<AIModelInfo[]>
  complete(request: AICompletionRequest, connection: AIProviderConnection): Promise<AICompletionResult>
  stream(request: AICompletionRequest, connection: AIProviderConnection): AsyncIterable<AIStreamChunk>
}
