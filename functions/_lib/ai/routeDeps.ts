import type { Env } from '../types'
import { AiAdminStore } from './store'
import { aiChatEnabled, aiRequestTimeoutMs, aiSsrfOptions, aiWriteEnabled, loadAiKeyring } from './runtime'
import type { AiConfigDependencies } from './configService'
import type { AiChatDependencies } from './chatService'
import type { AiChatStreamDependencies } from './chatStreamService'

export function createAiConfigDependencies(env: Env, requestId = ''): AiConfigDependencies {
  return {
    store: new AiAdminStore(env, requestId),
    keyring: loadAiKeyring(env),
    ssrf: aiSsrfOptions(env),
    timeoutMs: aiRequestTimeoutMs(env),
    now: () => new Date(),
  }
}

/** Wires the chat service to the same keyring, SSRF policy and timeout as config tests. */
export function createAiChatDependencies(env: Env, requestId = ''): AiChatDependencies {
  return {
    store: new AiAdminStore(env, requestId),
    keyring: loadAiKeyring(env),
    ssrf: aiSsrfOptions(env),
    timeoutMs: aiRequestTimeoutMs(env),
    now: () => new Date(),
    chatEnabled: aiChatEnabled(env),
    writeEnabled: aiWriteEnabled(env),
    requestId,
  }
}

/** Streaming shares the same keyring, SSRF, timeout and branch gates as JSON chat. */
export function createAiChatStreamDependencies(
  env: Env,
  requestId = '',
  signal?: AbortSignal,
): AiChatStreamDependencies {
  const store = new AiAdminStore(env, requestId)
  return {
    store,
    conversationStore: store,
    keyring: loadAiKeyring(env),
    ssrf: aiSsrfOptions(env),
    timeoutMs: aiRequestTimeoutMs(env),
    now: () => new Date(),
    chatEnabled: aiChatEnabled(env),
    writeEnabled: aiWriteEnabled(env),
    requestId,
    signal,
  }
}
