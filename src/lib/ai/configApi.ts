import type { AiProtocol, AiProviderConfigSummary, AiTestStatus } from './types'

export interface AiConfigView extends AiProviderConfigSummary {
  hasKey: boolean
}

export interface AiModelOption {
  id: string
  name?: string
}

export interface AiConfigCreateInput {
  name: string
  protocol: 'openai_compatible'
  baseUrl: string
  defaultModelId: string
  apiKey: string
  isDefault?: boolean
  enabled?: boolean
}

export interface AiConfigUpdateInput {
  name?: string
  protocol?: 'openai_compatible'
  baseUrl?: string
  defaultModelId?: string
  apiKey?: string
  enabled?: boolean
}

export interface AiConfigTestResult {
  ok: boolean
  status: AiTestStatus
  latencyMs: number
  modelCount: number | null
  error?: string
  warning?: string
}

export interface AiConfigStatus {
  chatEnabled: boolean
  writeEnabled: boolean
  protocols: AiProtocol[]
  keyStorage: string
}

export interface AiConfigDeleteResult {
  deleted: boolean
  defaultConfigId: string | null
  warning?: string
}

export interface AiConfigApiOptions {
  apiBase?: string
  fetcher?: typeof fetch
  timeoutMs?: number
}

export class AiConfigApiError extends Error {
  status: number
  code: string | null

  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = 'AiConfigApiError'
    this.status = status
    this.code = code
  }
}

function apiUrl(base: string | undefined, path: string): string {
  const root = (base || '/api/ai').replace(/\/+$/, '')
  return `${root}${path}`
}

async function readError(response: Response): Promise<AiConfigApiError> {
  let message = `AI 配置请求失败（${response.status}）`
  let code: string | null = null
  try {
    const text = await response.text()
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: unknown; code?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim()) message = parsed.error
        if (typeof parsed.code === 'string' && parsed.code.trim()) code = parsed.code
      } catch {
        // Do not expose raw server or provider bodies.
      }
    }
  } catch {
    // Keep the status-based message.
  }
  return new AiConfigApiError(message, response.status, code)
}

async function requestJson<T>(
  path: string,
  accessToken: string,
  options: AiConfigApiOptions,
  init: RequestInit = {},
): Promise<T> {
  if (!accessToken.trim()) throw new AiConfigApiError('需要登录云端账号后才能配置 AI 服务', 401, 'missing_token')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25_000)
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${accessToken}`)
  try {
    const response = await (options.fetcher ?? fetch)(apiUrl(options.apiBase, path), {
      ...init,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    })
    if (!response.ok) throw await readError(response)
    return await response.json() as T
  } catch (error) {
    if (controller.signal.aborted) throw new AiConfigApiError('AI 配置请求超时', 0, 'timeout')
    if (error instanceof AiConfigApiError || error instanceof SyntaxError) throw error
    throw new AiConfigApiError(error instanceof Error ? error.message : '网络请求失败', 0, 'network_error')
  } finally {
    clearTimeout(timer)
  }
}

function createBody(input: AiConfigCreateInput) {
  return {
    name: input.name,
    protocol: input.protocol,
    baseUrl: input.baseUrl,
    defaultModelId: input.defaultModelId,
    apiKey: input.apiKey,
    ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
  }
}

function updateBody(input: AiConfigUpdateInput) {
  return {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
    ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
    ...(input.defaultModelId !== undefined ? { defaultModelId: input.defaultModelId } : {}),
    ...(input.apiKey ? { apiKey: input.apiKey } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
  }
}

export async function listAiConfigs(accessToken: string, options: AiConfigApiOptions = {}): Promise<AiConfigView[]> {
  const data = await requestJson<{ configs: AiConfigView[] }>('/configs', accessToken, options)
  return data.configs
}

export async function createAiConfig(
  input: AiConfigCreateInput,
  accessToken: string,
  options: AiConfigApiOptions = {},
): Promise<AiConfigView> {
  const data = await requestJson<{ config: AiConfigView }>('/configs', accessToken, options, {
    method: 'POST',
    body: JSON.stringify(createBody(input)),
  })
  return data.config
}

export async function updateAiConfig(
  id: string,
  input: AiConfigUpdateInput,
  accessToken: string,
  options: AiConfigApiOptions = {},
): Promise<AiConfigView> {
  const data = await requestJson<{ config: AiConfigView }>(`/configs/${encodeURIComponent(id)}`, accessToken, options, {
    method: 'PATCH',
    body: JSON.stringify(updateBody(input)),
  })
  return data.config
}

export async function deleteAiConfig(id: string, accessToken: string, options: AiConfigApiOptions = {}): Promise<AiConfigDeleteResult> {
  return await requestJson<AiConfigDeleteResult>(`/configs/${encodeURIComponent(id)}`, accessToken, options, { method: 'DELETE' })
}

export async function setDefaultAiConfig(id: string, accessToken: string, options: AiConfigApiOptions = {}): Promise<AiConfigView> {
  const data = await requestJson<{ config: AiConfigView }>(`/configs/${encodeURIComponent(id)}/default`, accessToken, options, {
    method: 'POST',
  })
  return data.config
}

export async function testAiConfig(id: string, accessToken: string, options: AiConfigApiOptions = {}): Promise<AiConfigTestResult> {
  return await requestJson<AiConfigTestResult>(`/configs/${encodeURIComponent(id)}/test`, accessToken, options, {
    method: 'POST',
  })
}

export async function listAiModels(id: string, accessToken: string, options: AiConfigApiOptions = {}): Promise<AiModelOption[]> {
  const data = await requestJson<{ models: AiModelOption[] }>(`/configs/${encodeURIComponent(id)}/models`, accessToken, options)
  return data.models
}

export async function getAiConfigStatus(accessToken: string, options: AiConfigApiOptions = {}): Promise<AiConfigStatus> {
  return await requestJson<AiConfigStatus>('/status', accessToken, options)
}
