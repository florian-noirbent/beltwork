import { useEffect, useState } from 'react'

/** The tick of what moves between two snapshots: mining and factory progress, craft on the map. */
export const LIVE_PROGRESS_TICK_MS = 250

/**
 * Re-read every `tickMs` while `isActive`. While inactive it keeps the last value and runs no
 * timer.
 */
export function useNowMs(isActive: boolean, tickMs: number): number {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!isActive) {
      return
    }

    // Catch up on the next task rather than in the effect body (react-hooks/set-state-in-effect),
    // since the value may be old when the clock starts again.
    const catchUp = setTimeout(() => {
      setNowMs(Date.now())
    }, 0)
    const timer = setInterval(() => {
      setNowMs(Date.now())
    }, tickMs)

    return () => {
      clearTimeout(catchUp)
      clearInterval(timer)
    }
  }, [isActive, tickMs])

  return nowMs
}
