/** Matches the existing mobile breakpoint used by the app shell and CSS. */
export function isMobileUi(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}
