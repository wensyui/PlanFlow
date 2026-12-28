import type { AiConfigView, AiModelOption } from './configApi'

/**
 * In-memory, per-user AI page cache. Never persisted and never stores API
 * keys or secrets: config views only expose hasKey/keyLast4, and conversation
 * entries are the already-rendered chat messages.
 */
const MAX_CACHED_MESSAGES = 50

const configs = new Map<string, AiConfigView[]>()
const chatStatus = new Map<string, boolean | null>()
const models = new Map<string, AiModelOption[]>()
const conversations = new Map<string, unknown[]>()
const configEpoch = new Map<string, number>()
let allAccountEpoch = 0
const userAccountEpoch = new Map<string, number>()

function modelsKey(userId: string, configId: string) {
  return `${userId}:${configId}`
}

export function getCachedAiConfigs(userId: string | null | undefined): AiConfigView[] | null {
  if (!userId) return null
  return configs.get(userId) ?? null
}

export function setCachedAiConfigs(userId: string | null | undefined, list: AiConfigView[]) {
  if (!userId) return
  configs.set(userId, [...list])
}

/** Starts a configs load; only the latest epoch may write the shared cache. */
export function beginAiConfigsLoad(userId: string | null | undefined): number {
  if (!userId) return 0
  const next = (configEpoch.get(userId) ?? 0) + 1
  configEpoch.set(userId, next)
  return next
}

export function setCachedAiConfigsIfCurrent(userId: string | null | undefined, list: AiConfigView[], epoch: number): boolean {
  if (!userId || (configEpoch.get(userId) ?? 0) !== epoch) return false
  setCachedAiConfigs(userId, list)
  return true
}

export function getCachedChatStatus(userId: string | null | undefined): boolean | null {
  if (!userId) return null
  return chatStatus.has(userId) ? chatStatus.get(userId) ?? null : null
}

export function setCachedChatStatus(userId: string | null | undefined, enabled: boolean | null) {
  if (!userId) return
  chatStatus.set(userId, enabled)
}

export function getCachedAiModels(userId: string | null | undefined, configId: string): AiModelOption[] | null {
  if (!userId || !configId) return null
  return models.get(modelsKey(userId, configId)) ?? null
}

export function setCachedAiModels(userId: string | null | undefined, configId: string, list: AiModelOption[]) {
  if (!userId || !configId) return
  models.set(modelsKey(userId, configId), [...list])
}

/** Conversation cache keeps only the latest 50 messages; server history is untouched. */
export function getCachedConversation<T>(userId: string | null | undefined): T[] | null {
  if (!userId) return null
  const value = conversations.get(userId)
  return value ? (value as T[]) : null
}

export function setCachedConversation<T>(userId: string | null | undefined, messages: T[]) {
  if (!userId) return
  conversations.set(userId, messages.slice(-MAX_CACHED_MESSAGES))
}

export interface AiCacheEpoch {
  userId: string | null
  all: number
  user: number
}

/** Per-account generation; clear(user) bumps one account, logout bumps all. */
export function getAiCacheEpoch(userId: string | null | undefined): AiCacheEpoch {
  return {
    userId: userId ?? null,
    all: allAccountEpoch,
    user: userId ? (userAccountEpoch.get(userId) ?? 0) : 0,
  }
}

export function isAiCacheEpochCurrent(epoch: AiCacheEpoch): boolean {
  if (epoch.all !== allAccountEpoch) return false
  if (!epoch.userId) return true
  return (userAccountEpoch.get(epoch.userId) ?? 0) === epoch.user
}

/** Clears one user's cache, or all users when no userId is given. */
// Unsent text stays in memory and follows the same account invalidation as chat.
export const planningSessions = new Map<string, import('./agent/planningSession').PlanningSession>()
export const assistantDrafts = new Map<string,string>()

export function clearAiPageCache(userId?: string | null) {
  if (!userId) {
    allAccountEpoch += 1
    userAccountEpoch.clear()
    configs.clear()
    chatStatus.clear()
    models.clear()
    planningSessions.clear()
    assistantDrafts.clear()
    conversations.clear()
    configEpoch.clear()
    return
  }
  userAccountEpoch.set(userId, (userAccountEpoch.get(userId) ?? 0) + 1)
  configs.delete(userId)
  configEpoch.delete(userId)
  chatStatus.delete(userId)
  planningSessions.delete(userId)
  assistantDrafts.delete(userId)
  conversations.delete(userId)
  const prefix = `${userId}:`
  for (const key of [...models.keys()]) {
    if (key.startsWith(prefix)) models.delete(key)
  }
}

export const AI_CACHED_MESSAGE_LIMIT = MAX_CACHED_MESSAGES
