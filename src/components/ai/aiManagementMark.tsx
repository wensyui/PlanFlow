interface AiManagementMarkProps {
  size?: number
  className?: string
}

/**
 * AI management mark: a compact chip outline with circuit pins and a small
 * data trend line. It is intentionally distinct from the assistant star and
 * avoids a plain bar-chart silhouette.
 */
export function AiManagementMark({ size = 18, className }: AiManagementMarkProps) {
  return <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
    focusable="false"
    data-ai-management-mark
  >
    <rect x="5.25" y="5.25" width="13.5" height="13.5" rx="3" stroke="currentColor" strokeWidth="1.5"/>
    <path d="M9 2.75V5M15 2.75V5M9 19v2.25M15 19v2.25M2.75 9H5M2.75 15H5M19 9h2.25M19 15h2.25"
      stroke="currentColor" strokeWidth="1.35" strokeLinecap="round"/>
    <path d="m8.25 14.5 2.2-2.55 2.05 1.8 3.25-4.35" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <circle cx="8.25" cy="14.5" r="1" fill="currentColor"/>
    <circle cx="15.75" cy="9.4" r="1" fill="currentColor"/>
  </svg>
}
