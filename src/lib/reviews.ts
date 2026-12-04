import type { Review } from '../types'
import { localDateString } from '../date'
import { getStorage } from '../storage'

export const REVIEWS_KEY = 'planflow-v1-reviews'

export function sanitizeReviews(value: unknown): Review[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Review => Boolean(item) && typeof item === 'object'
    && typeof (item as Review).id === 'string' && typeof (item as Review).weekStart === 'string')
    .map(item => ({
      ...item,
      done: typeof item.done === 'string' ? item.done : '',
      unfinished: typeof item.unfinished === 'string' ? item.unfinished : '',
      reasons: typeof item.reasons === 'string' ? item.reasons : '',
      next: typeof item.next === 'string' ? item.next : '',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
    }))
}

export function reviewsKey(userId: string | null): string {
  return userId ? `${REVIEWS_KEY}:${userId}` : REVIEWS_KEY
}

export function loadStoredReviews(userId: string | null): Review[] {
  try {
    const raw = getStorage()?.getItem(reviewsKey(userId))
    return raw ? sanitizeReviews(JSON.parse(raw) as unknown) : []
  } catch {
    return []
  }
}

export function weekStartOf(date: string): string {
  const value = new Date(`${date}T00:00:00`)
  const day = (value.getDay() + 6) % 7
  value.setDate(value.getDate() - day)
  return localDateString(value)
}
