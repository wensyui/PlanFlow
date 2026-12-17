import { SEPARATE_PUSH_CONSENT } from '../../src/lib/webPush'
import type { PushSubscriptionRow } from './types'

type Recipient = Pick<PushSubscriptionRow, 'id' | 'user_id' | 'user_agent' | 'timezone' | 'enabled' | 'failure_count' | 'last_seen_at' | 'created_at' | 'consent_version'>

// User agents cannot identify physical devices. Explicit separate consent
// takes this endpoint out of the default group without removing older rows.
export function pushRecipients<T extends Recipient>(rows: T[]): T[] {
  const groups = new Map<string, T>()
  const seen = (row: T) => Date.parse(row.last_seen_at || row.created_at) || 0
  for (const row of rows) {
    if (!row.enabled || row.failure_count >= 5) continue
    const agent = row.user_agent?.trim()
    const key = !agent || row.consent_version === SEPARATE_PUSH_CONSENT
      ? row.id : JSON.stringify([row.user_id, agent, row.timezone])
    const prior = groups.get(key)
    if (!prior || Number(row.failure_count > 0) < Number(prior.failure_count > 0)
      || (Boolean(row.failure_count) === Boolean(prior.failure_count)
        && (seen(row) > seen(prior) || (seen(row) === seen(prior) && row.id > prior.id)))) {
      groups.set(key, row)
    }
  }
  return [...groups.values()]
}
