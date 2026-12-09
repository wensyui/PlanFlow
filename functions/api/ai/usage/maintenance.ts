import { errorResponse, getRequestId, json, methodNotAllowed, readJson } from '../../../_lib/http'
import { AiAdminStore } from '../../../_lib/ai/store'
import { cleanupUtcDay, requireAiMaintenanceSecret, rollupUtcDay } from '../../../_lib/ai/maintenanceService'
import type { PagesContext } from '../../../_lib/types'

interface MaintenanceBody {
  action?: 'rollup' | 'cleanup'
  day?: string
}

export async function onRequest(context: PagesContext): Promise<Response> {
  try {
    const { request, env } = context
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } })
    if (request.method !== 'POST') return methodNotAllowed(['POST', 'OPTIONS'])
    requireAiMaintenanceSecret(request, env)
    const body = await readJson<MaintenanceBody>(request, 8 * 1024)
    if (body.action !== 'rollup' && body.action !== 'cleanup') {
      return json({ error: '维护操作无效', code: 'invalid_request' }, 400)
    }
    if (typeof body.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.day)) {
      return json({ error: '日期格式无效', code: 'invalid_day' }, 400)
    }
    const store = new AiAdminStore(env, getRequestId(request))
    const result = body.action === 'rollup'
      ? await rollupUtcDay(store, body.day)
      : await cleanupUtcDay(store, body.day)
    return json(result)
  } catch (error) {
    return errorResponse(error)
  }
}
