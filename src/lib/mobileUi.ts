/** Matches the existing mobile breakpoint used by the app shell and CSS. */
export function isMobileUi(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}

export interface AndroidStandaloneInfo {
  mobile: boolean
  android: boolean
  standalone: boolean
  fullscreen: boolean
  minimalUi: boolean
  browser: boolean
  referrer: string
  installed: boolean
}

function matches(query: string): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia(query).matches
  } catch {
    return false
  }
}

/** Display-mode evidence first; android-app referrer is diagnostics only. */
export function androidStandaloneInfo(): AndroidStandaloneInfo {
  const mobile = isMobileUi()
  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
  const standalone = matches('(display-mode: standalone)')
  const fullscreen = matches('(display-mode: fullscreen)')
  const minimalUi = matches('(display-mode: minimal-ui)')
  const browser = matches('(display-mode: browser)')
  const referrer = typeof document !== 'undefined' ? document.referrer : ''
  return {
    mobile,
    android,
    standalone,
    fullscreen,
    minimalUi,
    browser,
    referrer,
    installed: mobile && android && (standalone || fullscreen || minimalUi),
  }
}

/** Android phone in an installed PWA. Unknown/unsupported modes degrade to false. */
export function isAndroidStandalonePwa(): boolean {
  return androidStandaloneInfo().installed
}
