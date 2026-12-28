import { turnUsage, type AiChatStreamUsage } from '../../../src/lib/ai/chat/protocol'
import { riskReport, wantsRiskRanking } from '../../../src/lib/ai/agent/risk'
import { parseAgentDecision } from '../../../src/lib/ai/agent/runtime'
import { authenticate } from '../../_lib/auth'
import { checkRateLimit } from '../../_lib/rateLimit'
import { HttpError, errorResponse, json, methodNotAllowed } from '../../_lib/http'
import { utf8ByteLength } from '../../../src/lib/ai/chatContextProtocol'
import { aiChatEnabled, aiWriteEnabled } from '../../_lib/ai/runtime'
import { createAiChatDependencies } from '../../_lib/ai/routeDeps'
import { runAiChat, type AiChatDependencies, type AiChatInput } from '../../_lib/ai/chatService'
import type { PagesContext } from '../../_lib/types'

/**
 * Best-effort in-isolate limits (see rateLimit.ts). They protect a single
 * Worker instance, not the whole edge: Cloudflare may run many isolates and
 * cold starts reset the counters. Production-grade global limits would need
 * Cloudflare Rate Limiting/KV/Durable Objects, which is out of scope for A3-1.
 */
export const AI_CHAT_RATE_LIMIT = 30
export const AI_CHAT_RATE_WINDOW_MS = 60_000
export const AI_CHAT_BURST_LIMIT = 10
export const AI_CHAT_BURST_WINDOW_MS = 10_000

const AI_CHAT_MAX_BODY_BYTES = 192 * 1024

/**
 * Usage ids are server-derived UUIDs. `ai_usage_events.request_id` is a uuid
 * column, so client headers (`x-request-id`) and `cf-ray` must never be used
 * as the database id. A fresh random UUID is generated for every chat request.
 */
export function serverChatRequestId(_request: Request): string {
  return crypto.randomUUID()
}

async function readChatJson<T>(request: Request): Promise<T> {
  const raw = await request.text()
  if (utf8ByteLength(raw) > AI_CHAT_MAX_BODY_BYTES) {
    throw new HttpError(413, 'body_too_large', '请求体过大')
  }
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON')
  }
}

export async function handleChat(
  context: PagesContext,
  dependencies?: AiChatDependencies,
): Promise<Response> {
  const { request, env } = context
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
  const auth = await authenticate(request, env)
  const chatEnabled = dependencies?.chatEnabled ?? aiChatEnabled(env)
  const writeEnabled = dependencies?.writeEnabled ?? aiWriteEnabled(env)
  if (!chatEnabled) throw new HttpError(503, 'ai_chat_disabled', 'AI 聊天暂未启用')
  checkRateLimit(`ai-chat:minute:${auth.userId}`, AI_CHAT_RATE_LIMIT, AI_CHAT_RATE_WINDOW_MS)
  checkRateLimit(`ai-chat:burst:${auth.userId}`, AI_CHAT_BURST_LIMIT, AI_CHAT_BURST_WINDOW_MS)
  const declaredLength = Number(request.headers.get('content-length') || '')
  if (Number.isFinite(declaredLength) && declaredLength > AI_CHAT_MAX_BODY_BYTES) {
    throw new HttpError(413, 'body_too_large', '请求体过大')
  }
  const body = await readChatJson<AiChatInput>(request)
  const deps = dependencies
    ? { ...dependencies, chatEnabled, writeEnabled }
    : createAiChatDependencies(env, serverChatRequestId(request))
  if (request.headers.get('X-PlanFlow-Mode') === 'agent-read') {
    const { agentTurn, ...input } = body as AiChatInput & { agentTurn?: { partialAnswer?: string; previousUsage?: AiChatStreamUsage; question: string; generation: number; canFinish: boolean; canChat?: boolean; summarize?: boolean; risk?: { today: string; rows: unknown } } }
    if (agentTurn?.partialAnswer !== undefined) {
      const { partialAnswer, question, generation, previousUsage } = agentTurn
      if (typeof question !== 'string' || !question.trim() || question.length > 4000 || !Number.isSafeInteger(generation) ||
          typeof partialAnswer !== 'string' || !partialAnswer.startsWith('未能生成完整分析，以下为已核实的数据。') || partialAnswer.length > 16000) {
        throw new HttpError(400, 'invalid_request', '无效的本地摘要')
      }
      // Only store a plain conversation pair, never a proposal or a billing record.
      const usage = previousUsage ? turnUsage(undefined, { usage: {totalTokens:previousUsage.totalTokens},
        costCny:previousUsage.costCny, usageRecorded:previousUsage.usageRecorded === true }) : undefined
      const persisted = deps.store.saveAgentTurn && !request.signal.aborted
        ? await deps.store.saveAgentTurn(auth.userId, generation, question.trim(), partialAnswer, '本地摘要', serverChatRequestId(request), usage).catch(() => false)
        : false
      return json({ persisted })
    }
    if (agentTurn?.risk) {
      const answer = riskReport(agentTurn.risk.rows, agentTurn.risk.today)
      if (!answer || typeof agentTurn.question !== 'string' || agentTurn.question.length > 4000 || !wantsRiskRanking(agentTurn.question)) {
        throw new HttpError(400, 'invalid_request', '项目风险数据无效')
      }
      const persisted = Number.isSafeInteger(agentTurn.generation) && deps.store.saveAgentTurn && !request.signal.aborted
        ? await deps.store.saveAgentTurn(auth.userId, agentTurn.generation, agentTurn.question, answer, '本地计算', serverChatRequestId(request), turnUsage()).catch(() => false)
        : false
      return json({ reply: JSON.stringify({ type: 'finish', text: answer }), persisted, usage: { totalTokens: 0 }, costCny: 0, usageRecorded: true })
    }
    const role=request.headers.get('X-PlanFlow-Expert')
    if(!agentTurn && (role==='intent'||role==='risk'||role==='planner'||role==='auditor')){
      return json(await runAiChat(auth.userId,{...input,feature:'query',context:undefined,maxOutputTokens:role==='intent'?900:220},
        {...deps,agentRead:true,expert:role}))
    }
    const question = typeof agentTurn?.question === 'string' ? agentTurn.question : ''
    const summaryTopic = /空档|空闲|空余|有空|时间窗|能塞|能放下/.test(question) ? 'availability'
      : /忙|成果|产出|工作量|效率/.test(question) ? 'workload' : undefined
    const summarize = agentTurn?.summarize === true && agentTurn.canFinish === true
    const result = await runAiChat(auth.userId, { ...input, feature: 'query', context: undefined },
      { ...deps, agentRead: true, summarize, summaryTopic, semantic: agentTurn?.canChat === true, nativeTools: !summarize && request.headers.get('X-PlanFlow-Tools') === 'native' })
    if (!agentTurn || !('reply' in result)) return json(result)
    if (summarize && result.reply.trim() && !/^(?:[\[{]|`{3})/.test(result.reply.trim())) {
      result.reply = JSON.stringify({ type: 'finish', text: result.reply.trim() })
    }
    const decision = parseAgentDecision(result.reply)
    let persisted = false
    if (typeof agentTurn.question === 'string' && agentTurn.question.trim() && agentTurn.question.length <= 4000 &&
        Number.isSafeInteger(agentTurn.generation) && deps.store.saveAgentTurn && !request.signal.aborted &&
        (decision?.type === 'ask' || (decision?.type === 'chat' && agentTurn.canChat === true) || (decision?.type === 'finish' && agentTurn.canFinish === true))) {
      persisted = await deps.store.saveAgentTurn(auth.userId, agentTurn.generation, agentTurn.question.trim(),
        decision.text, result.model, result.requestId, turnUsage(agentTurn.previousUsage, result)).catch(() => false)
    }
    return json({ ...result, persisted })
  }
  return json(await runAiChat(auth.userId, body, deps))
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    return await handleChat(context)
  } catch (error) {
    return errorResponse(error)
  }
}
