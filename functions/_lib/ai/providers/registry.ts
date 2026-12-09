import type { AiProtocol } from '../../../../src/lib/ai/types'
import { openAiCompatibleProvider } from './openai-compatible'
import type { AIProvider } from './types'

const providers = new Map<AiProtocol, AIProvider>([
  ['openai_compatible', openAiCompatibleProvider],
  // Native adapters are intentionally not implemented in P1-3A1-2.
])

export function resolveAiProvider(protocol: AiProtocol): AIProvider | null {
  return providers.get(protocol) ?? null
}

export function supportedAiProtocols(): AiProtocol[] {
  return [...providers.keys()]
}
