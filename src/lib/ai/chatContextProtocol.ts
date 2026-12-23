/**
 * Shared contract between the browser context builder and the Chat Gateway.
 * This module must stay dependency-free so both bundles can import it.
 */

export const AI_CHAT_CONTEXT_VERSION = 1

/** Whitelisted command names the client may label context blocks with. */
export const AI_CHAT_CONTEXT_SOURCES = [
  'query_daily_plan',
  'query_reminders',
  'query_tasks',
  'query_calendar',
  'query_projects',
  'query_stats',
  'query_important_days',
  'query_checkin',
  'query_action_targets',
] as const

export type AiChatContextSource = typeof AI_CHAT_CONTEXT_SOURCES[number]

export interface AiChatContextBlock {
  source: AiChatContextSource
  data: unknown
}

export interface AiChatContextPayload {
  version: typeof AI_CHAT_CONTEXT_VERSION
  generatedAt: string
  /** True when the client dropped a block or a command failed; data may be incomplete. */
  truncated: boolean
  commands: AiChatContextBlock[]
}

/** Client budget: serialized context must stay within 24 KiB of UTF-8 bytes. */
export const AI_CHAT_CLIENT_CONTEXT_MAX_BYTES = 24 * 1024
/** Server hard limit: 32 KiB of UTF-8 bytes after validation. */
export const AI_CHAT_SERVER_CONTEXT_MAX_BYTES = 32 * 1024
export const AI_CHAT_MAX_CONTEXT_BLOCKS = 6
export const AI_CHAT_CONTEXT_MAX_DEPTH = 8
export const AI_CHAT_CONTEXT_MAX_NODES = 5_000
export const AI_CHAT_CONTEXT_MAX_STRING_BYTES = 2_048
export const AI_CHAT_CONTEXT_MAX_GENERATED_AT_CHARS = 40

/** UTF-8 byte length, shared by client budgeting and server enforcement. */
export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}
