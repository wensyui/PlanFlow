import type { AiChatTrimRow } from './conversationTypes'

/**
 * Returns the seq boundary to delete below, or null when no trim is needed.
 * Keeps a suffix within maxMessages/maxBytes and never starts the kept window
 * on an assistant message (which would orphan it from its user turn).
 */
export function chatTrimCutoff(
  rows: readonly AiChatTrimRow[],
  maxMessages = 300,
  maxBytes = 512 * 1024,
): number | null {
  if (rows.length === 0) return null
  const ascending = [...rows].sort((a, b) => Number(a.seq) - Number(b.seq))
  const safeMessages = Math.max(2, Math.min(500, Math.trunc(maxMessages)))
  const safeBytes = Math.max(16 * 1024, Math.min(2 * 1024 * 1024, Math.trunc(maxBytes)))
  const encoder = new TextEncoder()
  let keepStart = Math.max(0, ascending.length - safeMessages)
  let bytes = ascending.slice(keepStart).reduce(
    (sum, row) => sum + encoder.encode(row.content).length,
    0,
  )
  while (keepStart < ascending.length - 1 && bytes > safeBytes) {
    bytes -= encoder.encode(ascending[keepStart].content).length
    keepStart += 1
  }
  if (keepStart > 0 && ascending[keepStart]?.role === 'assistant') {
    keepStart -= 1
  }
  if (keepStart <= 0) return null
  const cutoff = Number(ascending[keepStart].seq)
  return Number.isFinite(cutoff) && cutoff > 0 ? cutoff : null
}
