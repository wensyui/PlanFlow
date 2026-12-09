import {
  AI_COST_STATUSES,
  AI_CURRENCIES,
  AI_FEATURES,
  AI_PROTOCOLS,
  AI_USAGE_SOURCES,
  AI_USAGE_STATUSES,
  type AiCostStatus,
  type AiCurrency,
  type AiFeature,
  type AiProtocol,
  type AiUsageSource,
  type AiUsageStatus,
} from '../../../src/lib/ai/types'

export interface AiUsageReceiptPayload {
  version: 1
  requestId: string
  userId: string
  occurredAt: string
  issuedAt: string
  expiresAt: string
  providerConfigId: string | null
  providerKey: string
  providerName: string
  protocol: AiProtocol
  model: string
  feature: AiFeature
  status: AiUsageStatus
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  usageSource: AiUsageSource
  pricingId: string | null
  pricingVersion: string | null
  priceCurrency: AiCurrency | null
  inputPricePerMillion: number | null
  cachedInputPricePerMillion: number | null
  outputPricePerMillion: number | null
  fxRateToCny: number | null
  inputCostCny: number | null
  cachedInputCostCny: number | null
  outputCostCny: number | null
  totalCostCny: number | null
  costStatus: AiCostStatus
  latencyMs: number | null
  errorCode: string | null
}

export type AiReceiptErrorCode =
  | 'receipt_missing_secret'
  | 'receipt_invalid'
  | 'receipt_expired'

export class AiReceiptError extends Error {
  code: AiReceiptErrorCode

  constructor(code: AiReceiptErrorCode, message: string) {
    super(message)
    this.name = 'AiReceiptError'
    this.code = code
  }
}

const MAX_RECEIPT_LENGTH = 32 * 1024
const MIN_SECRET_LENGTH = 32

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4)
  let binary: string
  try {
    binary = atob(padded)
  } catch {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证编码无效')
  }
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function validateSecret(secret: string | undefined): string {
  const value = (secret || '').trim()
  if (value.length < MIN_SECRET_LENGTH) throw new AiReceiptError('receipt_missing_secret', '服务端未配置有效的 AI 用量凭证密钥')
  return value
}

async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  )
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function validatePayload(value: unknown): AiUsageReceiptPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证结构无效')
  }
  const item = value as Record<string, unknown>
  if (item.version !== 1) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证版本无效')
  for (const key of ['requestId', 'userId', 'occurredAt', 'issuedAt', 'expiresAt', 'providerKey', 'providerName', 'model']) {
    if (typeof item[key] !== 'string' || !item[key]) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证字段缺失')
  }
  if (item.providerConfigId !== null && typeof item.providerConfigId !== 'string') {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证配置字段无效')
  }
  if (item.pricingId !== null && typeof item.pricingId !== 'string') {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证价格字段无效')
  }
  if (!oneOf(item.protocol, AI_PROTOCOLS)) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证协议无效')
  if (!oneOf(item.feature, AI_FEATURES)) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证功能无效')
  if (!oneOf(item.status, AI_USAGE_STATUSES)) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证状态无效')
  if (!oneOf(item.usageSource, AI_USAGE_SOURCES)) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证 usage 来源无效')
  if (!oneOf(item.costStatus, AI_COST_STATUSES)) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证费用状态无效')
  if (item.priceCurrency !== null && !oneOf(item.priceCurrency, AI_CURRENCIES)) {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证币种无效')
  }
  if (item.errorCode !== null && (typeof item.errorCode !== 'string' || item.errorCode.length > 100)) {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证错误字段无效')
  }
  const tokenKeys = ['inputTokens', 'cachedInputTokens', 'outputTokens', 'totalTokens'] as const
  for (const key of tokenKeys) {
    if (item[key] !== null && !isFiniteNonNegative(item[key])) {
      throw new AiReceiptError('receipt_invalid', 'AI 用量凭证 Token 字段无效')
    }
  }
  const costKeys = ['inputCostCny', 'cachedInputCostCny', 'outputCostCny', 'totalCostCny'] as const
  for (const key of costKeys) {
    if (item[key] !== null && !isFiniteNonNegative(item[key])) {
      throw new AiReceiptError('receipt_invalid', 'AI 用量凭证费用字段无效')
    }
  }
  for (const key of ['inputPricePerMillion', 'cachedInputPricePerMillion', 'outputPricePerMillion', 'fxRateToCny'] as const) {
    if (item[key] !== null && !isFiniteNonNegative(item[key])) {
      throw new AiReceiptError('receipt_invalid', 'AI 用量凭证价格快照无效')
    }
  }
  if (item.latencyMs !== null && !isFiniteNonNegative(item.latencyMs)) {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证延迟字段无效')
  }
  return item as unknown as AiUsageReceiptPayload
}

/** Sign a server-issued usage receipt. The client never chooses token or cost values. */
export async function signAiUsageReceipt(
  payload: AiUsageReceiptPayload,
  secret: string | undefined,
): Promise<string> {
  const key = await hmacKey(validateSecret(secret), 'sign')
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(validatePayload(payload))))
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return `${body}.${bytesToBase64Url(new Uint8Array(signature))}`
}

export async function verifyAiUsageReceipt(
  token: string,
  secret: string | undefined,
  expectedUserId: string,
  now = new Date(),
): Promise<AiUsageReceiptPayload> {
  const key = await hmacKey(validateSecret(secret), 'verify')
  if (!token || token.length > MAX_RECEIPT_LENGTH) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证格式无效')
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证格式无效')
  const [body, signaturePart] = parts
  const signature = base64UrlToBytes(signaturePart)
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(body))
  if (!valid) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证签名无效')
  let decoded: unknown
  try {
    decoded = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body)))
  } catch {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证内容无效')
  }
  const payload = validatePayload(decoded)
  if (payload.userId !== expectedUserId) throw new AiReceiptError('receipt_invalid', 'AI 用量凭证不属于当前用户')
  const expiresAt = Date.parse(payload.expiresAt)
  const issuedAt = Date.parse(payload.issuedAt)
  if (!Number.isFinite(expiresAt) || !Number.isFinite(issuedAt) || expiresAt <= issuedAt) {
    throw new AiReceiptError('receipt_invalid', 'AI 用量凭证时间无效')
  }
  if (expiresAt <= now.getTime()) throw new AiReceiptError('receipt_expired', 'AI 用量凭证已过期')
  return payload
}
