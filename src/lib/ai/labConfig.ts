/**
 * Preview/local-only UI gate for the AI test workbench.
 * Production builds must leave VITE_AI_LAB_ENABLED unset so the entry and the
 * page stay hidden. The server has an independent gate: AI_CHAT_ENABLED.
 */
export const AI_LAB_UI_ENABLED = import.meta.env.DEV
  || (import.meta.env.VITE_AI_LAB_ENABLED as string | undefined)?.trim().toLowerCase() === 'true'

/**
 * Structured write candidates are opt-in only. Unlike the read-only lab this
 * must not follow DEV; set VITE_AI_WRITE_LAB_ENABLED=true explicitly.
 */
export const AI_WRITE_LAB_ENABLED = (import.meta.env.VITE_AI_WRITE_LAB_ENABLED as string | undefined)
  ?.trim().toLowerCase() === 'true'
