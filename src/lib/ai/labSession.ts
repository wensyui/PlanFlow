import { AiApiError } from './apiClient'
import { AiConfigApiError } from './configApi'
import type { BuiltChatContext } from './chatContext'

export interface LabChatMessage {
  role: 'user' | 'assistant'
  content: string
  error?: boolean
}

export interface LabContextSummary {
  commands: string[]
  empty: boolean
  truncated: boolean
  bytes: number
  label: string
}

export const LAB_MAX_HISTORY_MESSAGES = 6
export const LAB_MAX_HISTORY_CHARS = 12_000
export const LAB_MAX_QUESTION_CHARS = 4_000

/**
 * Keeps the newest non-error turns plus the new question. The server still
 * enforces its own message/count limits; this only avoids sending stale or
 * oversized local history.
 */
export function buildChatHistory(
  messages: readonly LabChatMessage[],
  question: string,
  maxMessages = LAB_MAX_HISTORY_MESSAGES,
  maxChars = LAB_MAX_HISTORY_CHARS,
): { role: 'user' | 'assistant'; content: string }[] {
  const text = typeof question === 'string' ? question.trim() : ''
  if (!text) return []
  const history = messages
    .filter(message => !message.error && (message.role === 'user' || message.role === 'assistant'))
    .map(message => ({ role: message.role, content: message.content }))
  const combined = [...history, { role: 'user' as const, content: text }]
  const limit = Math.max(1, Math.min(20, Math.trunc(maxMessages) || LAB_MAX_HISTORY_MESSAGES))
  const charLimit = Math.max(text.length, Math.trunc(maxChars) || LAB_MAX_HISTORY_CHARS)
  const kept: { role: 'user' | 'assistant'; content: string }[] = []
  let chars = 0
  for (let index = combined.length - 1; index >= 0; index -= 1) {
    const item = combined[index]
    const nextChars = chars + item.content.length
    if (kept.length >= limit) break
    if (kept.length > 0 && nextChars > charLimit) break
    kept.unshift(item)
    chars = nextChars
  }
  return kept
}

export function summariseContext(built: BuiltChatContext): LabContextSummary {
  const commands = [...built.commands]
  return {
    commands,
    empty: built.context === null,
    truncated: built.truncated,
    bytes: built.bytes,
    label: built.context === null
      ? '未注入业务数据'
      : `${commands.length} 个只读查询${built.truncated ? ' · 已裁剪' : ''}`,
  }
}

export function modelOptions(defaultModel: string, models: readonly { id: string; name?: string }[]): { id: string; label: string }[] {
  const options = new Map<string, string>()
  const fallback = defaultModel.trim()
  if (fallback) options.set(fallback, fallback)
  for (const model of models) {
    const id = typeof model.id === 'string' ? model.id.trim() : ''
    if (!id || options.has(id)) continue
    options.set(id, model.name?.trim() || id)
  }
  return [...options.entries()].map(([id, label]) => ({ id, label }))
}

export function labErrorMessage(error: unknown): string {
  if (error instanceof AiApiError) {
    if (error.status === 401 || error.status === 403 || error.code === 'missing_token') {
      return '登录状态已失效，请重新登录后再试。'
    }
    if (error.code === 'ai_chat_disabled') {
      return '服务端未启用 AI 聊天。Preview 需设置 AI_CHAT_ENABLED=true，生产必须保持关闭。'
    }
    if (error.code === 'rate_limited') return '请求过于频繁，请稍后再试。'
    if (error.code === 'context_too_large') return '上下文过大，服务端已拒绝本次请求。'
    if (error.code === 'ai_no_default_config') return '尚未配置可用的 AI 服务，请先到 AI 管理完成配置。'
    return error.message
  }
  if (error instanceof AiConfigApiError) {
    if (error.status === 401 || error.status === 403) return '登录状态已失效，请重新登录后再试。'
    return error.message
  }
  return error instanceof Error ? error.message : '请求失败，请稍后重试。'
}
