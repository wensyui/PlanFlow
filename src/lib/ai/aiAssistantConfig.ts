/**
 * UI gate for the formal AI assistant. Production exposes it only when
 * VITE_AI_LAB_ENABLED=true at build time; the server has an independent
 * AI_CHAT_ENABLED gate.
 */
export const AI_ASSISTANT_UI_ENABLED = import.meta.env.DEV
  || (import.meta.env.VITE_AI_LAB_ENABLED as string | undefined)?.trim().toLowerCase() === 'true'

/**
 * Structured write candidates are opt-in only. Unlike read-only assistant this
 * must not follow DEV; set VITE_AI_WRITE_LAB_ENABLED=true explicitly.
 */
export const AI_WRITE_UI_ENABLED = (import.meta.env.VITE_AI_WRITE_LAB_ENABLED as string | undefined)
  ?.trim().toLowerCase() === 'true'
