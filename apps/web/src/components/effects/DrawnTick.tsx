type DrawnTickProps = {
  className: string
  /** Without it the tick stands there from the start. */
  isDrawn?: boolean
}

/** A tick that draws itself when it appears. */
export function DrawnTick({ className, isDrawn = true }: DrawnTickProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M5 12.5l4.2 4.2L19 7" pathLength={1} className={isDrawn ? 'bw-draw' : undefined} />
    </svg>
  )
}
