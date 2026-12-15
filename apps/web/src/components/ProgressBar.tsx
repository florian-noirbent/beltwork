type ProgressBarProps = {
  /** Fraction done, from 0 to 1. A value outside that range is clamped. */
  progress: number
  /** Tailwind background class of the filled part, such as `bg-sky-400`. */
  colorClassName: string
  /** Accessible name of the bar, such as `Cycle progress`. Without it the bar is decorative. */
  label?: string
}

/**
 * A thin horizontal progress bar. With a `label` it is a `progressbar` for assistive technology,
 * with its value in whole percent.
 */
export function ProgressBar({ progress, colorClassName, label }: ProgressBarProps) {
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100)

  return (
    <div
      className="h-2 w-full overflow-hidden rounded bg-slate-800"
      {...(label
        ? {
            role: 'progressbar',
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': percent,
          }
        : {})}
    >
      <div className={`h-full ${colorClassName}`} style={{ width: `${percent}%` }} />
    </div>
  )
}
