/**
 * Shared SSE contract between the browser and the Chat Gateway.
 * Keep this module dependency-free so Functions and the app bundle can both
 * import it. It intentionally has no provider-specific fields.
 */

export type AiChatFeature = 'query' | 'mutate' | 'auto'

export type AiChatStreamEventName =
  | 'meta'
  | 'status'
  | 'answer'
  | 'operation'
  | 'usage'
  | 'done'
  | 'error'

export interface AiChatUsageView {
  costCny?: number | null
  local?: boolean
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
}

export interface AiChatStreamMeta {
  conversationId: string | null
  userMessageId: string | null
  assistantMessageId: string | null
  requestId: string
  model: string
  feature: AiChatFeature
  intent?: 'chat' | 'query' | 'operation' | 'flex'
  replayed: boolean
}

export interface AiChatStreamStatus {
  phase: 'generating' | 'finalizing'
}

export interface AiChatStreamAnswer {
  delta: string
}

export interface AiChatStreamOperation {
  proposalId: string
  operation: unknown | null
}

export interface AiChatStreamUsage extends AiChatUsageView {
  usageRecorded: boolean
}

export interface AiChatStreamDone {
  finishReason: 'stop' | 'length' | 'content_filter' | 'unknown'
  messageId: string | null
  usageRecorded: boolean
  persisted: boolean
}

export interface AiChatStreamError {
  code: string
  message: string
  retryable: boolean
  partial: boolean
}

export interface AiChatStreamEventMap {
  meta: AiChatStreamMeta
  status: AiChatStreamStatus
  answer: AiChatStreamAnswer
  operation: AiChatStreamOperation
  usage: AiChatStreamUsage
  done: AiChatStreamDone
  error: AiChatStreamError
}

export interface AiChatStreamEvent {
  event: AiChatStreamEventName
  data: unknown
}

export interface ParsedAiChatStreamEvent<T extends AiChatStreamEventName = AiChatStreamEventName> {
  event: T
  data: AiChatStreamEventMap[T]
}

export const AI_CHAT_STREAM_MAX_QUESTION_CHARS = 4_000
export const AI_CHAT_STREAM_MAX_MESSAGES = 20
export const AI_CHAT_STREAM_MAX_TOTAL_CHARS = 16_000
export const AI_CHAT_STREAM_MAX_CLIENT_MESSAGE_ID = 80
export const AI_CHAT_STREAM_HEARTBEAT_MS = 15_000

/** Serializes one named SSE event; `data` is always JSON on a single line. */
export function formatAiChatSseEvent(event: AiChatStreamEventName, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export function encodeAiChatSseEvent(event: AiChatStreamEventName, data: unknown): Uint8Array {
  return new TextEncoder().encode(formatAiChatSseEvent(event, data))
}

/** SSE comment used as a heartbeat without consuming an event type. */
export function formatAiChatSseComment(text = 'ping'): string {
  return `: ${text}\n\n`
}

function parseDataValue(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function parseEventBlock(block: string): AiChatStreamEvent | null {
  let event: string | null = null
  const dataLines: string[] = []
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
  }
  if (!event || dataLines.length === 0) return null
  if (!isAiChatStreamEventName(event)) return null
  const data = parseDataValue(dataLines.join('\n'))
  if (data === undefined) return null
  return { event, data }
}

const EVENT_NAMES = new Set<string>([
  'meta', 'status', 'answer', 'operation', 'usage', 'done', 'error',
])

export function isAiChatStreamEventName(value: string): value is AiChatStreamEventName {
  return EVENT_NAMES.has(value)
}

/**
 * Incremental SSE parser. It accepts arbitrary text chunks (including split
 * UTF-8 decoded chunks and CRLF) and only emits complete event blocks.
 */
export class AiChatSseParser {
  private buffer = ''

  push(chunk: string): AiChatStreamEvent[] {
    if (!chunk) return []
    this.buffer += chunk.replace(/\r\n/g, '\n')
    const events: AiChatStreamEvent[] = []
    let boundary = this.buffer.indexOf('\n\n')
    while (boundary >= 0) {
      const block = this.buffer.slice(0, boundary)
      this.buffer = this.buffer.slice(boundary + 2)
      const event = parseEventBlock(block)
      if (event) events.push(event)
      boundary = this.buffer.indexOf('\n\n')
    }
    return events
  }

  flush(): AiChatStreamEvent[] {
    const block = this.buffer.trim()
    this.buffer = ''
    if (!block) return []
    const event = parseEventBlock(block)
    return event ? [event] : []
  }
}

export function isAiChatStreamEvent(value: unknown, event: AiChatStreamEventName): value is AiChatStreamEvent {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && (value as { event?: unknown }).event === event
}

// Display totals for one user message only. Never used to debit or enforce budgets.
export function turnUsage(previous?: AiChatStreamUsage, reply?: {
  usage: { totalTokens: number | null }; costCny?: number | null; usageRecorded: boolean
}): AiChatStreamUsage {
  const sum = (a: number | null | undefined, b: number | null | undefined) =>
    typeof a === 'number' && a >= 0 && typeof b === 'number' && b >= 0 && Number.isFinite(a + b) ? a + b : null
  return {
    inputTokens: null, cachedInputTokens: null, outputTokens: null, reasoningTokens: null,
    totalTokens: reply ? sum(previous ? previous.totalTokens : 0, reply.usage.totalTokens) : 0,
    costCny: reply ? sum(previous ? previous.costCny : 0, reply.costCny) : 0,
    usageRecorded: reply ? (!previous || previous.usageRecorded === true) && reply.usageRecorded : false,
    local: !reply,
  }
}
