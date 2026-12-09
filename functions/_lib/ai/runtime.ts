import { HttpError } from '../http'
import type { Env } from '../types'
import { AiCryptoError, parseAiKeyring, type AiKeyring } from './crypto'
import type { AiSsrfOptions } from './ssrf'

/** Chat remains disabled until the ledger and confirmation gateway are implemented. */
export const AI_CHAT_ENABLED = false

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
