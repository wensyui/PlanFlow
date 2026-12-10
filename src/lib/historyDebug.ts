const DEBUG_KEY = 'planflow-history-debug'

/** Detailed history logs are off by default; boot log is always emitted once. */
export function historyDebugEnabled(): boolean {
  try {
    if (localStorage.getItem(DEBUG_KEY) === '1') return true
    return new URLSearchParams(window.location.search).get('historyDebug') === '1'
  } catch {
    return false
  }
}

function stateSummary(state: unknown): unknown {
  if (!state || typeof state !== 'object') return state
  const value = state as Record<string, unknown>
  return {
    planflowPage: value.planflowPage,
    planflowIndex: value.planflowIndex,
    planflowGuard: value.planflowGuard,
    planflowExit: value.planflowExit,
  }
}

function base() {
  return {
    href: window.location.href,
    pathname: window.location.pathname,
    hash: window.location.hash,
    length: window.history.length,
    state: stateSummary(window.history.state),
  }
}

/** Gated detailed log; callers only pass routing flags, never user business data. */
export function historyLog(event: string, data: Record<string, unknown> = {}) {
  if (!historyDebugEnabled()) return
  console.info('[PlanFlow history]', event, { ...base(), ...data })
}

/** One unconditional boot line to confirm the running bundle and PWA mode. */
export function historyBoot(data: Record<string, unknown> = {}) {
  console.info('[PlanFlow history] boot', { ...base(), ...data })
}
