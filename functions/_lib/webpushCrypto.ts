import { HttpError, requireEnv } from './http'
import { configuredVapidPublicKey } from './config'
import type { Env, FetchLike } from './types'

const encoder = new TextEncoder()
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60
const RECORD_SIZE = 4096
const MAX_PAYLOAD_BYTES = 3000

export interface VapidConfig {
  privateKey: JsonWebKey
  publicKey: string
  subject: string
}

export interface EncryptedPushBody {
  body: Uint8Array
  salt: Uint8Array
  serverPublicKey: Uint8Array
}

export interface PushSendResult {
  status: number
  ok: boolean
  invalidSubscription: boolean
  retryable: boolean
}

export function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  const padding = '='.repeat((4 - normalized.length % 4) % 4)
  const decoded = atob(normalized + padding)
  const bytes = new Uint8Array(decoded.length)
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index)
  return bytes
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function concatBytes(...values: Uint8Array[]): Uint8Array {
  const length = values.reduce((sum, value) => sum + value.length, 0)
  const result = new Uint8Array(length)
  let offset = 0
  for (const value of values) {
    result.set(value, offset)
    offset += value.length
  }
  return result
}

function uint32be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

function exactBytes(value: string, length: number, label: string): Uint8Array {
  const bytes = base64UrlToBytes(value)
  if (bytes.length !== length) throw new HttpError(400, 'invalid_push_keys', `${label} 长度无效`)
  return bytes
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bits: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits'])
  const derived = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    bits,
  )
  return new Uint8Array(derived)
}

export async function encryptWebPushPayload(
  payload: Uint8Array,
  p256dh: string,
  auth: string,
): Promise<EncryptedPushBody> {
  if (payload.byteLength > MAX_PAYLOAD_BYTES) throw new HttpError(413, 'payload_too_large', '推送内容过大')
  const userPublic = exactBytes(p256dh, 65, 'p256dh')
  const authSecret = exactBytes(auth, 16, 'auth')
  const userKey = await crypto.subtle.importKey(
    'raw',
    userPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: userKey },
    ephemeral.privateKey,
    256,
  ))
  const serverPublicKey = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey))
  const context = concatBytes(encoder.encode('WebPush: info\0'), userPublic, serverPublicKey)
  const ikm = await hkdf(authSecret, shared, context, 256)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 128)
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 96)
  const cekKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const plaintext = concatBytes(payload, new Uint8Array([0x02]))
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    cekKey,
    plaintext,
  ))
  return {
    body: concatBytes(salt, uint32be(RECORD_SIZE), new Uint8Array([serverPublicKey.length]), serverPublicKey, ciphertext),
    salt,
    serverPublicKey,
  }
}

export function loadVapidConfig(env: Env): VapidConfig {
  const raw = requireEnv(env.VAPID_PRIVATE_KEY_JWK, 'VAPID_PRIVATE_KEY_JWK')
  let privateKey: JsonWebKey
  try {
    privateKey = JSON.parse(raw) as JsonWebKey
  } catch {
    throw new HttpError(503, 'invalid_vapid_key', 'VAPID 私钥不是有效 JSON')
  }
  if (privateKey.kty !== 'EC' || privateKey.crv !== 'P-256' || typeof privateKey.d !== 'string'
    || typeof privateKey.x !== 'string' || typeof privateKey.y !== 'string') {
    throw new HttpError(503, 'invalid_vapid_key', 'VAPID 私钥必须是 P-256 EC JWK')
  }
  exactBytes(privateKey.d, 32, 'VAPID d')
  const publicKey = bytesToBase64Url(concatBytes(
    new Uint8Array([0x04]),
    exactBytes(privateKey.x, 32, 'VAPID x'),
    exactBytes(privateKey.y, 32, 'VAPID y'),
  ))
  const expectedPublic = configuredVapidPublicKey(env)
  if (expectedPublic && expectedPublic !== publicKey) {
    throw new HttpError(503, 'vapid_public_mismatch', 'VITE_VAPID_PUBLIC_KEY 与 VAPID_PRIVATE_KEY_JWK 不匹配')
  }
  const subject = requireEnv(env.VAPID_SUBJECT, 'VAPID_SUBJECT')
  if (!/^(mailto:|https:\/\/)/i.test(subject)) {
    throw new HttpError(503, 'invalid_vapid_subject', 'VAPID_SUBJECT 必须是 mailto: 或 https:// 地址')
  }
  return { privateKey, publicKey, subject }
}

export async function createVapidJwt(
  endpoint: string,
  config: VapidConfig,
  now = new Date(),
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'jwk',
    config.privateKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const payload = bytesToBase64Url(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + VAPID_LIFETIME_SECONDS,
    sub: config.subject,
  })))
  const input = encoder.encode(`${header}.${payload}`)
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    input,
  ))
  return `${header}.${payload}.${bytesToBase64Url(signature)}`
}

export async function sendWebPush(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: Uint8Array,
  env: Env,
  fetcher: FetchLike = fetch,
  now = new Date(),
): Promise<PushSendResult> {
  const config = loadVapidConfig(env)
  const encrypted = await encryptWebPushPayload(payload, subscription.p256dh, subscription.auth)
  const jwt = await createVapidJwt(subscription.endpoint, config, now)
  let response: Response
  try {
    response = await fetcher(subscription.endpoint, {
      method: 'POST',
      headers: {
        TTL: '86400',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: `vapid t=${jwt}, k=${config.publicKey}`,
      },
      body: encrypted.body,
    })
  } catch {
    return { status: 0, ok: false, invalidSubscription: false, retryable: true }
  }
  const invalidSubscription = response.status === 404 || response.status === 410
  const nonRetryableAuth = response.status === 401 || response.status === 403
  return {
    status: response.status,
    ok: response.ok,
    invalidSubscription,
    retryable: !response.ok && !invalidSubscription && !nonRetryableAuth,
  }
}
