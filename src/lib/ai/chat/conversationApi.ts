import { aiRequestJson, type AiApiOptions } from '../apiClient'
import type {
  AiChatFeature,
  AiChatUsageView,
} from './protocol'

export type AiChatMessageStatus = 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'error'
export type AiChatOperationState = 'pending' | 'applied' | 'cancelled' | 'expired' | 'failed'

export interface AiChatMessageView {
  id: string
  role: 'user' | 'assistant'
  status: AiChatMessageStatus
  feature: AiChatFeature
  content: string
  operation: {
    proposalId?: string
    operation?: unknown
    state?: AiChatOperationState
    appliedAt?: string | null
    resultId?: string | null
  } | null
  usage: (AiChatUsageView & { usageRecorded?: boolean }) | null
  model: string | null
  requestId: string | null
  clientMessageId: string | null
  finishReason: string | null
  errorCode: string | null
  createdAt: string
}

export interface AiChatConversationView {
  conversation: {
    id: string
    generation: number
    updatedAt: string
  }
  messages: AiChatMessageView[]
}

export interface ClearConversationResult {
  cleared: boolean
  generation: number | null
}

export interface AiOperationStateResult {
  messageId: string
  operationId: string
  state: AiChatOperationState
  appliedAt: string | null
}

export async function patchAiOperationState(
  accessToken: string,
  messageId: string,
  operationId: string,
  state: AiChatOperationState,
  resultId?: string | null,
  options: AiApiOptions = {},
): Promise<AiOperationStateResult> {
  return await aiRequestJson<AiOperationStateResult>('/conversation', accessToken, options, {
    method: 'PATCH',
    body: JSON.stringify({ messageId, operationId, state, ...(resultId ? { resultId } : {}) }),
  })
}

export async function getAiConversation(
  accessToken: string,
  options: AiApiOptions = {},
): Promise<AiChatConversationView> {
  return await aiRequestJson<AiChatConversationView>('/conversation', accessToken, options)
}

export async function clearAiConversation(
  accessToken: string,
  options: AiApiOptions = {},
): Promise<ClearConversationResult> {
  return await aiRequestJson<ClearConversationResult>('/conversation', accessToken, options, {
    method: 'DELETE',
  })
}
