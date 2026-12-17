const TRACE_KEY='planflow-return-trace'
export function traceText(){
  try{return localStorage.getItem(TRACE_KEY)||'[]'}catch{return '[]'}
}
export function clearTrace(){localStorage.removeItem(TRACE_KEY)}
export function toggleTrace(enabled:boolean){
  if(enabled)localStorage.setItem(DEBUG_KEY,'1')
  else localStorage.removeItem(DEBUG_KEY)
}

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
  const row={time:new Date().toISOString(),event,length:history.length,state:stateSummary(history.state),
    ...Object.fromEntries(Object.entries(data).filter(([key])=>['layers','priority','index','visible','mode','result','needsParent','needsRootGuard'].includes(key)))}
  try{localStorage.setItem(TRACE_KEY,JSON.stringify([...JSON.parse(traceText()).slice(-149),row]))}catch{/* storage may be unavailable */}
  console.info('[PlanFlow history]',row)
}

/** One unconditional boot line to confirm the running bundle and PWA mode. */
export function historyBoot(data: Record<string, unknown> = {}) {
  historyLog('boot')
  console.info('[PlanFlow history] boot', { ...base(), ...data })
}
