type ProgressRingProps = {
  /** From 0 to 1. */
  share: number
  className: string
}

/** A circle that fills up clockwise from the top. Decoration: the words around it say the numbers. */
export function ProgressRing({ share, className }: ProgressRingProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      fill="none"
      strokeWidth="4"
      className={`-rotate-90 ${className}`}
    >
      <circle cx="24" cy="24" r="21" className="stroke-slate-500/30" />
      <circle
        cx="24"
        cy="24"
        r="21"
        stroke="currentColor"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={share <= 0 ? '0 2' : `${Math.min(1, share)} 2`}
        className="transition-[stroke-dasharray] duration-700 ease-out-soft"
      />
    </svg>
  )
}
