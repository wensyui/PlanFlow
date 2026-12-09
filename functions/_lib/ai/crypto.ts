export type AiCryptoErrorCode =
  | 'missing_keyring'
  | 'invalid_keyring'
  | 'missing_active_version'
  | 'unknown_key_version'
  | 'invalid_api_key'
  | 'invalid_ciphertext'
  | 'decrypt_failed'

export class AiCryptoError extends Error {
  code: AiCryptoErrorCode

  constructor(code: AiCryptoErrorCode, message: string) {
    super(message)
    this.name = 'AiCryptoError'
    this.code = code
  }
}

export interface AiKeyring {
  activeVersion: string
  keys: Map<string, Uint8Array>
}

export interface AiEncryptedApiKey {
  ciphertext: string
  iv: string
  keyVersion: string
  last4: string
}

const KEY_BYTES = 32
const IV_BYTES = 12
const MAX_API_KEY_LENGTH = 4096
const VERSION_PATTERN = /^[A-Za-z0-9._-]{1,32}$/

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  let binary: string
  try {
    binary = atob(value)
  } catch {
    throw new AiCryptoError('invalid_keyring', '密钥材料不是有效 base64')
  }
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function parseAiKeyring(raw: string | undefined, activeVersion: string | undefined): AiKeyring {
  if (!raw || !raw.trim()) throw new AiCryptoError('missing_keyring', '服务端未配置 AI 配置加密密钥')
  if (!activeVersion || !VERSION_PATTERN.test(activeVersion.trim())) {
    throw new AiCryptoError('missing_active_version', '服务端未配置有效的 AI 密钥版本')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new AiCryptoError('invalid_keyring', 'AI 密钥环不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AiCryptoError('invalid_keyring', 'AI 密钥环格式无效')
  }
  const keys = new Map<string, Uint8Array>()
  for (const [version, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!VERSION_PATTERN.test(version) || typeof value !== 'string') {
      throw new AiCryptoError('invalid_keyring', 'AI 密钥环包含无效版本或密钥')
    }
    const bytes = base64ToBytes(value)
    if (bytes.byteLength !== KEY_BYTES) {
      throw new AiCryptoError('invalid_keyring', 'AI 主密钥必须是 32 字节')
    }
    keys.set(version, bytes)
  }
  const active = activeVersion.trim()
  if (!keys.has(active)) {
    throw new AiCryptoError('missing_active_version', 'AI 当前密钥版本不在密钥环中')
  }
  return { activeVersion: active, keys }
}

function aadFor(userId: string, configId: string, keyVersion: string): Uint8Array {
  if (!userId || !configId) throw new AiCryptoError('invalid_api_key', '缺少 AI 配置归属信息')
  return new TextEncoder().encode(`planflow:ai-provider-config:${userId}:${configId}:${keyVersion}`)
}

async function importAesKey(bytes: Uint8Array): Promise<CryptoKey> {
  return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

export async function encryptAiApiKey(
  apiKey: string,
  input: { userId: string; configId: string; keyring: AiKeyring },
): Promise<AiEncryptedApiKey> {
  const normalized = apiKey.trim()
  if (!normalized || normalized.length > MAX_API_KEY_LENGTH) {
    throw new AiCryptoError('invalid_api_key', 'API Key 为空或长度超限')
  }
  const key = input.keyring.keys.get(input.keyring.activeVersion)
  if (!key) throw new AiCryptoError('unknown_key_version', '当前 AI 密钥版本不可用')
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const aad = aadFor(input.userId, input.configId, input.keyring.activeVersion)
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    await importAesKey(key),
    new TextEncoder().encode(normalized),
  )
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
    iv: bytesToBase64(iv),
    keyVersion: input.keyring.activeVersion,
    last4: normalized.length <= 4 ? '••••' : normalized.slice(-4),
  }
}

export async function decryptAiApiKey(
  record: AiEncryptedApiKey,
  input: { userId: string; configId: string; keyring: AiKeyring },
): Promise<string> {
  const key = input.keyring.keys.get(record.keyVersion)
  if (!key) throw new AiCryptoError('unknown_key_version', 'AI 配置使用了未知密钥版本')
  let ciphertext: Uint8Array
  let iv: Uint8Array
  try {
    ciphertext = base64ToBytes(record.ciphertext)
    iv = base64ToBytes(record.iv)
  } catch {
    throw new AiCryptoError('invalid_ciphertext', 'AI 配置密文格式无效')
  }
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16) {
    throw new AiCryptoError('invalid_ciphertext', 'AI 配置密文或 IV 长度无效')
  }
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aadFor(input.userId, input.configId, record.keyVersion),
        tagLength: 128,
      },
      await importAesKey(key),
      ciphertext,
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new AiCryptoError('decrypt_failed', 'AI 配置解密失败')
  }
}
