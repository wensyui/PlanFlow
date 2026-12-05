/** A session change from one signed-in account to another, without a logout. */
export function isDirectAccountSwitch(previousId: string | null, nextId: string | null): boolean {
  return Boolean(previousId && nextId && previousId !== nextId)
}

/** First interactive sign-in from local/demo mode; local data may conflict with cloud data. */
export function isInteractiveInitialLogin(previousId: string | null, nextId: string | null, event: string): boolean {
  return previousId === null && nextId !== null && event === 'SIGNED_IN'
}
