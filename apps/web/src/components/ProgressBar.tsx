import { useState } from 'react'

type ProgressBarProps = {
  /** From 0 to 1. A value outside that range is clamped. */
  progress: number
  /** Such as `bg-sky-400`. */
  colorClassName: string
  /** The accessible name. Without it the bar is decorative. */
  label?: string
  /** From 0 to 1: the player's own part of the progress, in brass at its start. */
  ownProgress?: number
  /** A light runs along the bar: its work goes on now. */
  isRunning?: boolean
}

export function ProgressBar({
  progress,
  colorClassName,
  label,
  ownProgress = 0,
  isRunning = false,
}: ProgressBarProps) {
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100)
  // A bar that is full from the start does not flash.
  const [shown, setShown] = useState({ percent, hasFilled: false })
  if (shown.percent !== percent) {
    setShown({ percent, hasFilled: percent === 100 })
  }

  return (
    <div
      className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80 shadow-[inset_0_1px_2px_rgb(0_0_0/0.5)]"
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
      <div
        className={`h-full rounded-full transition-[width] duration-500 ease-out-soft ${colorClassName} ${shown.hasFilled ? 'bw-bar-full' : isRunning && percent < 100 ? 'bw-bar-running' : ''}`}
        style={{ width: `${percent}%` }}
      />
      {ownProgress > 0 ? (
        <div
          className="absolute inset-y-0 left-0 min-w-1 rounded-full bg-amber-300 transition-[width] duration-500 ease-out-soft"
          style={{ width: `${Math.min(progress, ownProgress, 1) * 100}%` }}
        />
      ) : null}
    </div>
  )
}
