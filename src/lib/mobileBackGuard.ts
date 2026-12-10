import { useEffect, useRef } from 'react'
import { isAndroidStandalonePwa, isMobileUi } from './mobileUi'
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
let exitGuardArmed = false
let exitPromptHandler: (() => void) | null = null
let exitEligible: (() => boolean) | null = null
let exitRearmTimer = 0
let exitAllowedAt = 0
let exitSuppressUntil = 0

function ensureSentinel() {
  if (removalTimer) { window.clearTimeout(removalTimer); removalTimer = 0 }
  if (sentinelPushed) return
  sentinelPushed = true
  const state = { ...(window.history.state || {}), planflowGuard: true }
  window.history.pushState(state, '', window.location.href)
  historyLog('sentinel push', { layers: layers.length, exitGuardArmed })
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
      scheduleExitRearm(200)
    }
  }, 120)
}

function removeLayer(layer: BackLayer) {
  const index = layers.indexOf(layer)
  if (index === -1) return
  layers.splice(index, 1)
  historyLog('layer remove', { priority: layer.priority, layers: layers.length })
  scheduleSentinelRemoval()
  if (layers.length === 0) scheduleExitRearm(200)
}

/** Registers one closeable layer; returns an unregister function. */
export function registerMobileBackLayer(close: () => void, priority = 20): () => void {
  if (!isMobileUi()) return () => {}
  const layer: BackLayer = { close, priority }
  exitGuardArmed = false
  layers.push(layer)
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
    skipNextPop = false
    historyLog('back guard skip cleanup')
    return true
  }
  if (!sentinelPushed) return false
  sentinelPushed = false
  historyLog('back guard consume', { layers: layers.length, exitGuardArmed, statePage: (event.state as { planflowPage?: string } | null)?.planflowPage ?? null })
  exitGuardArmed = false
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
  if (layers.length > 0) ensureSentinel()
  return true
}

/** True while the current history entry is the guard sentinel. */
export function isMobileBackSentinelCurrent(): boolean {
  return isMobileUi() && sentinelPushed && Boolean(window.history.state?.planflowGuard)
}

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
    disarmMobileExitGuard()
    historyLog('navigation fold', { folded: false, layers: layers.length, sentinelPushed })
    return false
  }
  sentinelPushed = false
  disarmMobileExitGuard()
  for (const layer of [...layers]) {
    if (layer.priority === 20) layer.close()
  }
  historyLog('navigation fold', { folded: true, layers: layers.length })
  return true
}

/** Configures the Android PWA double-back exit guard (called once by App). */
export function configureMobileExitGuard(onPrompt: () => void, eligible: () => boolean) {
  exitPromptHandler = onPrompt
  exitEligible = eligible
}

function isFocusEditable(): boolean {
  return isEditable(typeof document === 'undefined' ? null : document.activeElement)
}

function exitEligibleNow(): boolean {
  return isAndroidStandalonePwa() && Boolean(exitEligible?.()) && layers.length === 0 && !isFocusEditable()
}

function scheduleExitRearm(delay: number) {
  if (exitRearmTimer) window.clearTimeout(exitRearmTimer)
  exitRearmTimer = window.setTimeout(() => {
    exitRearmTimer = 0
    if (Date.now() < exitSuppressUntil) return
    armMobileExitGuard()
  }, delay)
}

/** Arms one exit sentinel for the Android PWA home page. At most one exists. */
export function armMobileExitGuard() {
  if (exitGuardArmed || sentinelPushed) return
  if (!exitEligibleNow()) return
  if (skipNextPop || removalTimer) {
    scheduleExitRearm(200)
    return
  }
  if (Date.now() < exitSuppressUntil) {
    scheduleExitRearm(exitSuppressUntil - Date.now())
    return
  }
  sentinelPushed = true
  exitGuardArmed = true
  window.history.pushState({ ...(window.history.state || {}), planflowGuard: true, planflowExit: true }, '', window.location.href)
  historyLog('exit guard arm', { layers: layers.length })
}

function disarmMobileExitGuard() {
  if (exitGuardArmed) historyLog('exit guard disarm')
  exitGuardArmed = false
  if (exitRearmTimer) { window.clearTimeout(exitRearmTimer); exitRearmTimer = 0 }
}

/**
 * Android PWA home double-back. The first back consumes the exit sentinel and
 * prompts; the second back within 2s is passed through to the platform. After
 * the pass-through, re-arming is suppressed for 2s so the next system back is
 * not swallowed by a fresh sentinel.
 */
export function consumeMobileExitGuard(event: PopStateEvent): boolean {
  if (!isAndroidStandalonePwa()) return false
  if (skipNextPop) return false
  if (layers.length > 0) return false
  if (!exitGuardArmed) {
    if (exitAllowedAt && Date.now() - exitAllowedAt <= 2000) {
      exitAllowedAt = 0
      exitSuppressUntil = Date.now() + 2000
      scheduleExitRearm(2000)
      historyLog('exit guard allow second back', { layers: layers.length })
    }
    return false
  }
  if (!sentinelPushed) return false
  const state = event.state as { planflowPage?: string } | null
  if (state?.planflowPage !== 'home') return false
  sentinelPushed = false
  exitGuardArmed = false
  exitAllowedAt = Date.now()
  exitSuppressUntil = 0
  historyLog('exit guard prompt', { layers: layers.length })
  exitPromptHandler?.()
  scheduleExitRearm(2000)
  return true
}

function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable
}

/**
 * When an input is focused on mobile, the first system back only leaves the
 * input (blur, content preserved). Page-level fields use priority 10 (below
 * menus); fields inside a dialog use 35 (above the dialog, below its Select or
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
          }, inDialog ? 35 : 10)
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
  useEffect(() => {
    if (!open || !isMobileUi()) return
    return registerMobileBackLayer(() => closeRef.current(), priority)
  }, [open, priority])
}
