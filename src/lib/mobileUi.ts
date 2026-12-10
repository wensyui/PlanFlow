/** Matches the existing mobile breakpoint used by the app shell and CSS. */
export function isMobileUi(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}

/** Android phone in an installed PWA (standalone display mode). */
export function isAndroidStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  if (!isMobileUi() || !/Android/i.test(navigator.userAgent)) return false
  try {
    return window.matchMedia('(display-mode: standalone)').matches
  } catch {
    return false
  }
}
