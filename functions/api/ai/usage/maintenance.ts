import { json } from '../../../_lib/http'
import type { PagesContext } from '../../../_lib/types'

/**
 * P1-3A2 uses raw ai_usage_events as the only usage source. Daily rollup and
 * raw cleanup would delete or duplicate that source, so the route is disabled.
 * Tables stay in place for rollback only.
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
  }
  return json({
    error: '用量维护已停用：原始事件是唯一统计源，不执行日聚合或清理',
    code: 'ai_usage_maintenance_disabled',
  }, 410)
}
