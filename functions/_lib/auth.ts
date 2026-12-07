import { HttpError, bearerToken } from './http'
import { supabaseAnonKey, supabaseUrl } from './config'
import type { AuthUser, Env, FetchLike } from './types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Supabase Auth validates the access token (signature, expiry, audience) and
 * returns the canonical user. The server never trusts a user_id from the body.
 */
export async function authenticate(request: Request, env: Env, fetcher: FetchLike = fetch): Promise<AuthUser> {
  const token = bearerToken(request)
  const base = supabaseUrl(env)
  const anon = supabaseAnonKey(env)
  let response: Response
  try {
    response = await fetcher(`${base}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anon,
        Accept: 'application/json',
      },
    })
  } catch {
    throw new HttpError(503, 'auth_unavailable', '账号验证服务暂不可用')
  }
  if (!response.ok) throw new HttpError(401, 'invalid_token', '登录凭证无效或已过期')
  const user = await response.json() as { id?: unknown }
  if (typeof user.id !== 'string' || !UUID.test(user.id)) throw new HttpError(401, 'invalid_user', '账号信息无效')
  return { userId: user.id, token }
}
