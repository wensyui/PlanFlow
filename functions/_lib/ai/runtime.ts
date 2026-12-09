import { HttpError } from '../http'
import type { Env } from '../types'
import { AiCryptoError, parseAiKeyring, type AiKeyring } from './crypto'
import type { AiSsrfOptions } from './ssrf'

/**
 * Safe default for tests and environments without bindings. Runtime gating is
 * `aiChatEnabled(env)`; production must not set AI_CHAT_ENABLED.
 */
export const AI_CHAT_ENABLED = false

function allowedBranches(raw?: string): Set<string> {
  return new Set((raw || '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean))
}

/**
 * Fail-closed branch gate: missing/empty branches, main and production are
 * always rejected, and the branch must appear in the explicit allowlist.
 */
function branchAllowed(branch: string, raw?: string): boolean {
  if (!branch || branch === 'main' || branch === 'production') return false
  return allowedBranches(raw).has(branch)
}

/**
 * Chat is enabled only when AI_CHAT_ENABLED=true and CF_PAGES_BRANCH exactly
 * matches AI_CHAT_ALLOWED_BRANCHES (or AI_WRITE_ALLOWED_BRANCHES as fallback).
 */
export function aiChatEnabled(env: Env): boolean {
  if ((env.AI_CHAT_ENABLED || '').trim().toLowerCase() !== 'true') return false
  const branch = (env.CF_PAGES_BRANCH || '').trim().toLowerCase()
  const allowlist = env.AI_CHAT_ALLOWED_BRANCHES || env.AI_WRITE_ALLOWED_BRANCHES
  return branchAllowed(branch, allowlist)
}

/**
 * Structured write proposals are fail-closed: chat must be enabled, the write
 * flag must be exactly true, and the branch must exactly match
 * AI_WRITE_ALLOWED_BRANCHES. main/production are rejected even if listed.
 */
export function aiWriteEnabled(env: Env): boolean {
  if (!aiChatEnabled(env)) return false
  if ((env.AI_WRITE_ENABLED || '').trim().toLowerCase() !== 'true') return false
  const branch = (env.CF_PAGES_BRANCH || '').trim().toLowerCase()
  return branchAllowed(branch, env.AI_WRITE_ALLOWED_BRANCHES)
}

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_TIMEOUT_MS = 60_000

export function loadAiKeyring(env: Env): AiKeyring {
  try {
    return parseAiKeyring(env.AI_CONFIG_KEYRING, env.AI_CONFIG_ACTIVE_KEY_VERSION)
  } catch (error) {
    throw new HttpError(
      503,
      'ai_keyring_unavailable',
      error instanceof AiCryptoError ? 'AI 配置加密暂不可用' : 'AI 配置加密暂不可用',
    )
  }
}

export function aiAllowedPorts(env: Env): number[] {
  const raw = (env.AI_ALLOWED_PORTS || '').trim()
  if (!raw) return [443]
  const values = raw.split(',').map(value => Number(value.trim())).filter(value => Number.isInteger(value) && value >= 1 && value <= 65_535)
  if (values.length === 0) throw new HttpError(503, 'invalid_ai_config', 'AI 允许端口配置无效')
  return [...new Set(values)]
}

export function aiSsrfOptions(env: Env): AiSsrfOptions {
  return { allowedPorts: aiAllowedPorts(env) }
}

export function aiRequestTimeoutMs(env: Env): number {
  const raw = Number(env.AI_REQUEST_TIMEOUT_MS || DEFAULT_TIMEOUT_MS)
  if (!Number.isFinite(raw)) return DEFAULT_TIMEOUT_MS
  return Math.max(1_000, Math.min(MAX_TIMEOUT_MS, Math.trunc(raw)))
}
