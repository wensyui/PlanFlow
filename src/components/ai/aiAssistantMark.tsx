interface AiAssistantMarkProps {
  size?: number
  className?: string
}

/**
 * PlanFlow's compact intelligence mark: a restrained geometric star with a
 * light orbit. It deliberately avoids robot, avatar and brain metaphors.
 */
export function AiAssistantMark({ size = 18, className }: AiAssistantMarkProps) {
  return <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
    focusable="false"
    data-ai-assistant-mark
  >
    <path
      d="M12 2.75 14.05 9.2 20.5 11.25 14.05 13.3 12 19.75 9.95 13.3 3.5 11.25 9.95 9.2 12 2.75Z"
      fill="currentColor"
    />
    <path
      d="M4.4 18.75c3.15-1.95 8.85-1.95 12 0"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
      opacity=".55"
    />
    <circle cx="18.55" cy="18.85" r="1.05" fill="currentColor" opacity=".7"/>
  </svg>
}
