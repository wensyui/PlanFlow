import type { AiChatFeature, AiChatUsageView } from '../../../src/lib/ai/chat/protocol'

export type AiChatMessageRole = 'user' | 'assistant'
export type AiChatMessageStatus = 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'error'
export type AiChatFinishReason = 'stop' | 'length' | 'content_filter' | 'unknown'

export interface AiChatConversationRow {
  id: string
  user_id: string
  generation: number
  created_at: string
  updated_at: string
}

export interface AiChatMessageUsage extends AiChatUsageView {
  usageRecorded: boolean
}

export interface AiChatMessageRow {
  id: string
  conversation_id: string
  user_id: string
  seq: number
  generation: number
  role: AiChatMessageRole
  status: AiChatMessageStatus
  feature: AiChatFeature
  content: string
  operation: unknown | null
  usage: AiChatMessageUsage | null
  model: string | null
  request_id: string | null
  client_message_id: string | null
  reply_to_message_id: string | null
  finish_reason: AiChatFinishReason | null
  error_code: string | null
  created_at: string
  updated_at: string
}

export interface AiChatUserMessageInsert {
  conversation_id: string
  user_id: string
  generation: number
  content: string
  client_message_id: string
  request_id: string
  model: string
  feature: AiChatFeature
}

export interface AiChatAssistantMessageInsert {
  conversation_id: string
  user_id: string
  generation: number
  reply_to_message_id: string
  request_id: string
  model: string
  feature: AiChatFeature
}

export interface AiChatAssistantMessagePatch {
  status: AiChatMessageStatus
  content: string
  operation: unknown | null
  usage: AiChatMessageUsage | null
  finish_reason: AiChatFinishReason | null
  error_code: string | null
}

export interface AiChatTrimRow {
  id: string
  seq: number
  role: AiChatMessageRole
  content: string
}
