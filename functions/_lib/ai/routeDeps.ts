import type { Env } from '../types'
import { AiAdminStore } from './store'
import { aiRequestTimeoutMs, aiSsrfOptions, loadAiKeyring } from './runtime'
import type { AiConfigDependencies } from './configService'

export function createAiConfigDependencies(env: Env, requestId = ''): AiConfigDependencies {
  return {
    store: new AiAdminStore(env, requestId),
    keyring: loadAiKeyring(env),
    ssrf: aiSsrfOptions(env),
    timeoutMs: aiRequestTimeoutMs(env),
    now: () => new Date(),
  }
}
