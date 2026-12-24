import { useEffect, useState } from 'react'

/** The tick of what moves between two snapshots: mining and factory progress, craft on the map. */
export const LIVE_PROGRESS_TICK_MS = 250

/**
 * The current time, re-read every `tickMs` while `isActive`, for a component that shows a live
 * countdown. While inactive it keeps the last value and runs no timer.
 *
 * @param isActive Whether the clock should advance.
 * @param tickMs Milliseconds between two reads.
 * @returns The time of the last read, in epoch milliseconds.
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
