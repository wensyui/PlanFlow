import { HttpError } from './http'

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 2000

/**
 * Best-effort per-isolate rate limit. It reduces accidental request storms but
 * is not a distributed guarantee; production should additionally use
 * Cloudflare Rate Limiting/KV/Durable Objects before public launch.
 */
export function checkRateLimit(key: string, limit = 30, windowMs = 60_000): void {
  const now = Date.now()
  if (buckets.size > MAX_BUCKETS) {
    for (const [bucketKey, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(bucketKey)
    if (buckets.size > MAX_BUCKETS) buckets.clear()
  }
  const current = buckets.get(key)
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }
  if (current.count >= limit) throw new HttpError(429, 'rate_limited', '请求过于频繁，请稍后再试')
  current.count += 1
}
