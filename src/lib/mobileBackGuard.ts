import { useEffect, useLayoutEffect, useRef } from 'react'
import { isMobileUi } from './mobileUi'
import { historyLog } from './historyDebug'

/**
 * P1-4 mobile back guard.
 *
 * One sentinel history entry backs the whole overlay stack, so opening a modal
 * with a select inside it does not stack multiple history entries. Browser back
 * pops exactly one layer (topmost) and keeps the sentinel while layers remain.
 * Desktop never pushes a sentinel and never consumes popstate events.
 */

type BackLayer = { close: () => void; priority: number }

const layers: BackLayer[] = []
let sentinelPushed = false
let skipNextPop = false
let removalTimer = 0

function ensureSentinel() {
  if (removalTimer) { window.clearTimeout(removalTimer); removalTimer = 0 }
  if (skipNextPop || (sentinelPushed && window.history.state?.planflowGuard)) return
  sentinelPushed = true
  const state = { ...(window.history.state || {}), planflowGuard: true }
  window.history.pushState(state, '', window.location.href)
  historyLog('sentinel push', { layers: layers.length })
}

function scheduleSentinelRemoval() {
  if (layers.length > 0) return
  if (removalTimer) window.clearTimeout(removalTimer)
  removalTimer = window.setTimeout(() => {
    removalTimer = 0
    if (layers.length > 0) return
    if (!sentinelPushed) return
    sentinelPushed = false
    if (window.history.state?.planflowGuard) {
      skipNextPop = true
      window.history.back()
    }
  }, 120)
}

function removeLayer(layer: BackLayer) {
  const index = layers.indexOf(layer)
  if (index === -1) return
  layers.splice(index, 1)
  historyLog('layer remove', { priority: layer.priority, layers: layers.length })
  scheduleSentinelRemoval()
}

/** Registers one closeable layer; returns an unregister function. */
export function registerMobileBackLayer(close: () => void, priority = 20): () => void {
  if (!isMobileUi()) return () => {}
  const layer: BackLayer = { close, priority }
  layers.push(layer)
  resetMobileRootExitArm()
  historyLog('layer register', { priority, layers: layers.length })
  ensureSentinel()
  return () => removeLayer(layer)
}

/**
 * Called by App's popstate handler before page state updates. Returns true when
 * the event belonged to the mobile overlay stack (or to sentinel cleanup) and
 * the page must not navigate.
 */
export function consumeMobileBackPop(event: PopStateEvent): boolean {
  if (!isMobileUi()) return false
  if (skipNextPop) {
    // An overlay can reopen between history.back() and its asynchronous pop.
    sentinelPushed = false
    skipNextPop = false
    if (layers.length) ensureSentinel()
    historyLog('back guard skip cleanup')
    return true
  }
  if (!sentinelPushed && !layers.length) return false
  sentinelPushed = false
  historyLog('back guard consume', { layers: layers.length, statePage: (event.state as { planflowPage?: string } | null)?.planflowPage ?? null })
  // Fragment navigation (typing/linking #page) creates a state-less entry and
  // must be followed by App. Guarded back always lands on an app page entry.
  const state = event.state as { planflowPage?: string } | null
  if (!state?.planflowPage) return false
  // A sentinel can briefly outlive its last layer while removal is scheduled.
  // In that window let App follow the hash (a normal hash navigation is not a
  // guarded back); a real back press lands on the same page entry.
  if (layers.length === 0) return false
  // popstate reports the state of the destination entry, so the sentinel flag
  // (not event.state) is what identifies a guarded back. Close the top layer
  // but keep it registered: a dirty-form confirmation can open on top of the
  // same modal, and its own unmount unregisters the layer.
  let topIndex = -1
  let topPriority = -Infinity
  for (let index = 0; index < layers.length; index += 1) {
    if (layers[index].priority >= topPriority) { topPriority = layers[index].priority; topIndex = index }
  }
  const layer = topIndex >= 0 ? layers[topIndex] : null
  layer?.close()
  resetMobileRootExitArm()
  if (layers.length > 0) ensureSentinel()
  return true
}

/** True while the current history entry is the guard sentinel. */
export function isMobileBackSentinelCurrent(): boolean {
  return isMobileUi() && sentinelPushed && Boolean(window.history.state?.planflowGuard)
}

const ROOT_EXIT_WINDOW_MS = 2_000
let exitTimer=0
let restoreWatcher:(()=>void)|undefined
let suspendWatcher:(()=>void)|undefined

export function resetMobileRootExitArm(){
  if(!exitTimer)return
  window.clearTimeout(exitTimer)
  exitTimer=0
  const state=history.state
  if(state?.planflowRootGuard&&isMobileUi()){
    history.pushState({planflowPage:state.planflowPage,planflowIndex:0,planflowRootGuarded:true},'',location.href)
  }
  restoreWatcher?.()
}

// The first Back has consumed the guard. Leave the native second Back alone.
// Restore protection only on timeout or when another interaction starts.
export function armMobileExit(page:string){
  suspendWatcher?.()
  history.replaceState({planflowPage:page,planflowIndex:0,planflowRootGuard:true,planflowRootGuarded:true},'','#'+page)
  exitTimer=window.setTimeout(resetMobileRootExitArm,ROOT_EXIT_WINDOW_MS)
  historyLog('root back prompt',{windowMs:ROOT_EXIT_WINDOW_MS})
}

export function nativeExitPending(){return !!exitTimer}

/**
 * Folds a current sentinel into an upcoming page navigation. Transient menus
 * are dismissed silently; dialogs cover the in-app back button and keep their
 * own guards. Returns true when App should replace the current entry instead
 * of pushing a new one, so no stale sentinel is left underneath.
 */
export function prepareMobilePageNavigation(): boolean {
  if (!isMobileUi()) return false
  if (removalTimer) { window.clearTimeout(removalTimer); removalTimer = 0 }
  if (!isMobileBackSentinelCurrent()) {
    if (sentinelPushed && !layers.length) sentinelPushed = false
    historyLog('navigation fold', { folded: false, layers: layers.length, sentinelPushed })
    return false
  }
  sentinelPushed = false
  for (const layer of [...layers]) {
    if (layer.priority === 20) layer.close()
  }
  historyLog('navigation fold', { folded: true, layers: layers.length })
  return true
}

function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable
}

/**
 * When an input is focused on mobile, the first system back only leaves the
 * input (blur, content preserved). Page-level fields use priority 25 (above
 * menus); fields inside a dialog use 37 (above the dialog, below its Select or
 * confirmation). The layer is released shortly after focus leaves, so
 * navigation is never blocked by a stale activeElement.
 */
export function useMobileInputBackGuard() {
  useEffect(() => {
    if (!isMobileUi()) return
    let unregister: (() => void) | null = null
    let layerInDialog = false
    let pendingTimer = 0
    const sync = () => {
      const active = document.activeElement
      if (isEditable(active)) {
        if (pendingTimer) { window.clearTimeout(pendingTimer); pendingTimer = 0 }
        const inDialog = Boolean(active?.closest('[role="dialog"]'))
        if (unregister && inDialog !== layerInDialog) {
          unregister()
          unregister = null
        }
        if (!unregister) {
          layerInDialog = inDialog
          unregister = registerMobileBackLayer(() => {
            const focused = document.activeElement
            if (focused instanceof HTMLElement) focused.blur()
          }, inDialog ? 37 : 25)
        }
        return
      }
      if (!unregister || pendingTimer) return
      pendingTimer = window.setTimeout(() => {
        pendingTimer = 0
        if (isEditable(document.activeElement)) return
        unregister?.()
        unregister = null
      }, 120)
    }
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    sync()
    return () => {
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      if (pendingTimer) window.clearTimeout(pendingTimer)
      unregister?.()
      unregister = null
    }
  }, [])
}

/** Registers a layer while `open` is true. The latest onClose is always used. */
export function useMobileBackLayer(open: boolean, onClose: () => void, priority = 20) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useLayoutEffect(() => {
    if (!open || !isMobileUi()) return
    return registerMobileBackLayer(() => closeRef.current(), priority)
  }, [open, priority])
}

// Android Chrome can skip script-created history entries on system Back.
// Route a native close request through the same single pop as the toolbar.
export function watchAndroidClose(back:()=>void){
  type Watcher=EventTarget & {destroy:()=>void}
  const Watch=(window as Window & {CloseWatcher?:new()=>Watcher}).CloseWatcher
  if(!Watch||!/Android/i.test(navigator.userAgent))return ()=>{}
  let watcher:Watcher|undefined
  let last=-Infinity
  const arm=()=>{
    watcher?.destroy()
    if(!isMobileUi()||exitTimer)return
    try{watcher=new Watch()}catch{return}
    watcher.addEventListener('close',()=>{
      arm()
      if(document.hidden||skipNextPop||performance.now()-last<160)return
      last=performance.now()
      historyLog('android close',{layers:layers.length})
      if(isMobileBackSentinelCurrent())window.history.back()
      else if(layers.length)consumeMobileBackPop(new PopStateEvent('popstate',{state:history.state}))
      else back()
    },{once:true})
  }
  restoreWatcher=arm
  suspendWatcher=()=>watcher?.destroy()
  const media=matchMedia('(max-width: 767px)')
  media.addEventListener('change',arm)
  arm()
  return ()=>{restoreWatcher=suspendWatcher=undefined;media.removeEventListener('change',arm);watcher?.destroy()}
}
