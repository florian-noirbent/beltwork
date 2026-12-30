import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '../features/effects/motionPreference'

type CountUpOptions = { delayMs: number; durationMs?: number }

/**
 * Counts from zero to `target` once, after the element appears. `null` options, and reduced motion,
 * give the target at once.
 */
export function useCountUp(target: number, options: CountUpOptions | null): number {
  const [share, setShare] = useState(() => (options === null || prefersReducedMotion() ? 1 : 0))
  const delayMs = options?.delayMs ?? 0
  const durationMs = options?.durationMs ?? 600
  const isCounting = share < 1

  useEffect(() => {
    if (!isCounting) {
      return
    }
    const startsAt = performance.now() + delayMs
    let frame = 0
    const step = (nowMs: number) => {
      const next = Math.min(1, Math.max(0, (nowMs - startsAt) / durationMs))
      setShare(1 - (1 - next) ** 3)
      if (next < 1) {
        frame = requestAnimationFrame(step)
      }
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [isCounting, delayMs, durationMs])

  return isCounting ? Math.floor(target * share) : target
}
