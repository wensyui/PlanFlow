import type { AiProtocol } from '../../../src/lib/ai/types'
import { HttpError } from '../http'
import { AiCryptoError, decryptAiApiKey, encryptAiApiKey, type AiKeyring } from './crypto'
import { resolveAiProvider } from './providers/registry'
import type { AIModelInfo, AIProvider, AIProviderConnection } from './providers/types'
import { AIProviderError } from './providers/types'
import { validateAiBaseUrl, type AiSsrfOptions } from './ssrf'
import type {
  AiProviderConfigInsert,
  AiProviderConfigPatch,
  AiProviderConfigRow,
  AiProviderConfigSummaryRow,
} from './types'

export interface AiConfigStore {
  listProviderConfigs(userId: string): Promise<AiProviderConfigSummaryRow[]>
  getProviderConfig(userId: string, id: string): Promise<AiProviderConfigRow | null>
  getDefaultProviderConfig(userId: string): Promise<AiProviderConfigRow | null>
  insertProviderConfig(input: AiProviderConfigInsert): Promise<AiProviderConfigRow>
  updateProviderConfig(userId: string, id: string, patch: AiProviderConfigPatch): Promise<AiProviderConfigRow>
  deleteProviderConfig(userId: string, id: string): Promise<void>
  clearDefaultProviderConfigs(userId: string): Promise<void>
}

export interface AiConfigDependencies {
  store: AiConfigStore
  keyring: AiKeyring
  ssrf?: AiSsrfOptions
  timeoutMs?: number
  now?: () => Date
  providerResolver?: (protocol: AiProtocol) => AIProvider | null
}

export interface AiConfigInput {
  name?: unknown
  protocol?: unknown
  baseUrl?: unknown
  defaultModelId?: unknown
  apiKey?: unknown
  isDefault?: unknown
  enabled?: unknown
}

export interface AiProviderConfigView {
  id: string
  userId: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  defaultModelId: string
  isDefault: boolean
  enabled: boolean
  lastTestStatus: string
  lastTestAt: string | null
  lastTestError: string | null
  lastTestLatencyMs: number | null
  hasKey: true
  keyLast4: string
  keyUpdatedAt: string
  createdAt: string
  updatedAt: string
}

export interface AiProviderTestResult {
  ok: boolean
  status: 'ok' | 'failed'
  latencyMs: number
  modelCount: number | null
  error?: string
  warning?: string
}

export interface AiConfigDeleteResult {
  deleted: true
  defaultConfigId: string | null
  warning?: string
}

const SUPPORTED_PROTOCOLS = new Set<AiProtocol>(['openai_compatible'])
const MAX_API_KEY_LENGTH = 4096

function asString(value: unknown, label: string, required: boolean, max: number): string {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, 'invalid_request', `${label}不能为空`)
    return ''
  }
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', `${label}格式无效`)
  const text = value.trim()
  if (required && !text) throw new HttpError(400, 'invalid_request', `${label}不能为空`)
  if (text.length > max) throw new HttpError(400, 'invalid_request', `${label}过长`)
  return text
}

function asBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new HttpError(400, 'invalid_request', `${label}必须是布尔值`)
  return value
}

function asProtocol(value: unknown): AiProtocol {
  const protocol = asString(value, '协议类型', true, 40) as AiProtocol
  if (!SUPPORTED_PROTOCOLS.has(protocol)) {
    throw new HttpError(400, 'unsupported_protocol', '第一版仅支持 OpenAI Compatible 协议')
  }
  return protocol
}

function normalizeBaseUrl(value: unknown, deps: AiConfigDependencies): string {
  const raw = asString(value, 'Base URL', true, 2048)
  let url: URL
  try {
    url = validateAiBaseUrl(raw, { allowedPorts: deps.ssrf?.allowedPorts })
  } catch {
    throw new HttpError(400, 'base_url_rejected', 'Base URL 未通过安全校验')
  }
  const normalized = url.toString()
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

function asApiKey(value: unknown, required: boolean): string | undefined {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, 'invalid_request', 'API Key 不能为空')
    return undefined
  }
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', 'API Key 格式无效')
  const text = value.trim()
  if (!text) {
    if (required) throw new HttpError(400, 'invalid_request', 'API Key 不能为空')
    return undefined
  }
  if (text.length > MAX_API_KEY_LENGTH) throw new HttpError(400, 'invalid_request', 'API Key 过长')
  return text
}

function toView(row: AiProviderConfigRow | AiProviderConfigSummaryRow): AiProviderConfigView {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.base_url,
    defaultModelId: row.default_model_id,
    isDefault: row.is_default,
    enabled: row.enabled,
    lastTestStatus: row.last_test_status,
    lastTestAt: row.last_test_at,
    lastTestError: row.last_test_error,
    lastTestLatencyMs: row.last_test_latency_ms,
    hasKey: true,
    keyLast4: row.api_key_last4,
    keyUpdatedAt: row.key_updated_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function providerFor(protocol: AiProtocol, deps: AiConfigDependencies): AIProvider {
  const provider = (deps.providerResolver ?? resolveAiProvider)(protocol)
  if (!provider) throw new HttpError(400, 'unsupported_protocol', '当前协议暂未开放')
  return provider
}

async function decryptFor(row: AiProviderConfigRow, deps: AiConfigDependencies): Promise<string> {
  try {
    return await decryptAiApiKey({
      ciphertext: row.api_key_ciphertext,
      iv: row.api_key_iv,
      keyVersion: row.api_key_version,
      last4: row.api_key_last4,
    }, {
      userId: row.user_id,
      configId: row.id,
      keyring: deps.keyring,
    })
  } catch (error) {
    if (error instanceof AiCryptoError) {
      throw new HttpError(500, 'ai_key_unavailable', 'AI 配置密钥暂不可用')
    }
    throw error
  }
}

async function connectionFor(
  row: AiProviderConfigRow,
  deps: AiConfigDependencies,
): Promise<AIProviderConnection> {
  return {
    protocol: row.protocol,
    baseUrl: row.base_url,
    apiKey: await decryptFor(row, deps),
    model: row.default_model_id,
    timeoutMs: deps.timeoutMs ?? 15_000,
    ssrf: deps.ssrf,
  }
}

function providerError(error: unknown, operation: 'test' | 'models'): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof AIProviderError) {
    if (error.code === 'timeout') return new HttpError(504, 'provider_timeout', 'AI 服务请求超时')
    if (error.code === 'aborted') return new HttpError(499, 'provider_aborted', 'AI 服务请求已取消')
    if (error.code === 'auth') return new HttpError(502, 'provider_auth', 'AI 服务认证失败')
    if (error.code === 'rate_limit') return new HttpError(503, 'provider_busy', 'AI 服务请求过于频繁')
    if (error.code === 'unsupported_models') return new HttpError(502, 'model_list_failed', '模型列表不可用；仍可手动填写模型 ID')
    if (error.code === 'ssrf_blocked') return new HttpError(400, 'base_url_rejected', 'AI 服务地址未通过安全校验')
    return new HttpError(502, operation === 'models' ? 'model_list_failed' : 'provider_error', 'AI 服务请求失败')
  }
  return new HttpError(502, operation === 'models' ? 'model_list_failed' : 'provider_error', 'AI 服务请求失败')
}

function testErrorMessage(error: unknown): string {
  if (error instanceof AIProviderError) {
    if (error.code === 'unsupported_models') return '模型列表不可用；仍可手动填写模型 ID'
    return error.message.slice(0, 120)
  }
  if (error instanceof HttpError) return error.message.slice(0, 120)
  return 'AI 服务请求失败'
}

function validateCreate(input: AiConfigInput, deps: AiConfigDependencies) {
  const name = asString(input.name, '服务名称', true, 80)
  const protocol = asProtocol(input.protocol)
  const baseUrl = normalizeBaseUrl(input.baseUrl, deps)
  const defaultModelId = asString(input.defaultModelId, '模型 ID', false, 200)
  const apiKey = asApiKey(input.apiKey, true)
  if (!apiKey) throw new HttpError(400, 'invalid_request', 'API Key 不能为空')
  const isDefault = asBoolean(input.isDefault, '默认服务')
  const enabled = asBoolean(input.enabled, '启用状态') ?? true
  return { name, protocol, baseUrl, defaultModelId, apiKey, isDefault, enabled }
}

export async function listProviderConfigs(
  userId: string,
  deps: AiConfigDependencies,
): Promise<AiProviderConfigView[]> {
  const rows = await deps.store.listProviderConfigs(userId)
  return rows.map(toView)
}

export async function getProviderConfig(
  userId: string,
  id: string,
  deps: AiConfigDependencies,
): Promise<AiProviderConfigView> {
  const row = await deps.store.getProviderConfig(userId, id)
  if (!row) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  return toView(row)
}

export async function createProviderConfig(
  userId: string,
  input: AiConfigInput,
  deps: AiConfigDependencies,
): Promise<AiProviderConfigView> {
  const values = validateCreate(input, deps)
  const id = crypto.randomUUID()
  const encrypted = await encryptAiApiKey(values.apiKey, { userId, configId: id, keyring: deps.keyring })
  const previousDefault = await deps.store.getDefaultProviderConfig(userId)
  const makeDefault = values.isDefault === true || previousDefault === null
  if (makeDefault && !values.enabled) {
    throw new HttpError(400, 'invalid_request', '默认服务必须启用')
  }
  if (makeDefault && previousDefault) await deps.store.clearDefaultProviderConfigs(userId)
  try {
    const row = await deps.store.insertProviderConfig({
      id,
      user_id: userId,
      name: values.name,
      protocol: values.protocol,
      base_url: values.baseUrl,
      default_model_id: values.defaultModelId,
      api_key_ciphertext: encrypted.ciphertext,
      api_key_iv: encrypted.iv,
      api_key_version: encrypted.keyVersion,
      api_key_last4: encrypted.last4,
      is_default: makeDefault,
      enabled: values.enabled,
    })
    return toView(row)
  } catch (error) {
    if (makeDefault && previousDefault) {
      await deps.store.updateProviderConfig(userId, previousDefault.id, { is_default: true }).catch(() => undefined)
    }
    throw error
  }
}

export async function updateProviderConfig(
  userId: string,
  id: string,
  input: AiConfigInput,
  deps: AiConfigDependencies,
): Promise<AiProviderConfigView> {
  const row = await deps.store.getProviderConfig(userId, id)
  if (!row) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  if (input.isDefault !== undefined) throw new HttpError(400, 'invalid_request', '请使用默认服务切换接口')
  const patch: AiProviderConfigPatch = {}
  if (input.name !== undefined) patch.name = asString(input.name, '服务名称', true, 80)
  if (input.protocol !== undefined) patch.protocol = asProtocol(input.protocol)
  if (input.baseUrl !== undefined) patch.base_url = normalizeBaseUrl(input.baseUrl, deps)
  if (input.defaultModelId !== undefined) patch.default_model_id = asString(input.defaultModelId, '模型 ID', false, 200)
  if (input.enabled !== undefined) {
    const enabled = asBoolean(input.enabled, '启用状态')
    if (enabled === false && row.is_default) throw new HttpError(400, 'invalid_request', '请先切换默认服务再停用')
    patch.enabled = enabled
  }
  const apiKey = asApiKey(input.apiKey, false)
  if (apiKey) {
    const encrypted = await encryptAiApiKey(apiKey, { userId, configId: row.id, keyring: deps.keyring })
    patch.api_key_ciphertext = encrypted.ciphertext
    patch.api_key_iv = encrypted.iv
    patch.api_key_version = encrypted.keyVersion
    patch.api_key_last4 = encrypted.last4
    patch.key_updated_at = new Date().toISOString()
  }
  if (Object.keys(patch).length === 0) return toView(row)
  return toView(await deps.store.updateProviderConfig(userId, row.id, patch))
}

export async function setDefaultProviderConfig(
  userId: string,
  id: string,
  deps: AiConfigDependencies,
): Promise<AiProviderConfigView> {
  const target = await deps.store.getProviderConfig(userId, id)
  if (!target) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  if (!target.enabled) throw new HttpError(400, 'invalid_request', '停用的服务不能设为默认')
  if (target.is_default) return toView(target)
  const previous = await deps.store.getDefaultProviderConfig(userId)
  await deps.store.clearDefaultProviderConfigs(userId)
  try {
    const updated = await deps.store.updateProviderConfig(userId, target.id, { is_default: true })
    return toView(updated)
  } catch (error) {
    if (previous) {
      await deps.store.updateProviderConfig(userId, previous.id, { is_default: true }).catch(() => undefined)
    }
    throw error
  }
}

export async function deleteProviderConfig(
  userId: string,
  id: string,
  deps: AiConfigDependencies,
): Promise<AiConfigDeleteResult> {
  const target = await deps.store.getProviderConfig(userId, id)
  if (!target) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  await deps.store.deleteProviderConfig(userId, target.id)
  if (!target.is_default) return { deleted: true, defaultConfigId: null }
  const remaining = await deps.store.listProviderConfigs(userId)
  const next = remaining.find(item => item.enabled)
  if (!next) return { deleted: true, defaultConfigId: null }
  try {
    await deps.store.clearDefaultProviderConfigs(userId)
    const updated = await deps.store.updateProviderConfig(userId, next.id, { is_default: true })
    return { deleted: true, defaultConfigId: updated.id }
  } catch {
    return { deleted: true, defaultConfigId: null, warning: '默认服务未自动切换，请手动设置' }
  }
}

export async function testProviderConfig(
  userId: string,
  id: string,
  deps: AiConfigDependencies,
): Promise<AiProviderTestResult> {
  const row = await deps.store.getProviderConfig(userId, id)
  if (!row) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  const provider = providerFor(row.protocol, deps)
  const connection = await connectionFor(row, deps)
  const started = Date.now()
  let models: AIModelInfo[] = []
  let error: unknown = null
  try {
    models = await provider.listModels(connection)
  } catch (caught) {
    error = caught
  }
  const latencyMs = Math.max(0, Date.now() - started)
  const status = error ? 'failed' : 'ok'
  const message = error ? testErrorMessage(error) : null
  try {
    await deps.store.updateProviderConfig(userId, row.id, {
      last_test_status: status,
      last_test_at: (deps.now?.() ?? new Date()).toISOString(),
      last_test_error: message,
      last_test_latency_ms: latencyMs,
    })
  } catch {
    // The provider result is still useful even if the test status cannot be persisted.
    return {
      ok: !error,
      status,
      latencyMs,
      modelCount: error ? null : models.length,
      ...(message ? { error: message } : {}),
      warning: '连接测试结果未能保存',
    }
  }
  return {
    ok: !error,
    status,
    latencyMs,
    modelCount: error ? null : models.length,
    ...(message ? { error: message } : {}),
  }
}

export async function listProviderModels(
  userId: string,
  id: string,
  deps: AiConfigDependencies,
): Promise<AIModelInfo[]> {
  const row = await deps.store.getProviderConfig(userId, id)
  if (!row) throw new HttpError(404, 'ai_config_not_found', 'AI 服务配置不存在')
  const provider = providerFor(row.protocol, deps)
  const connection = await connectionFor(row, deps)
  try {
    return await provider.listModels(connection)
  } catch (error) {
    throw providerError(error, 'models')
  }
}
