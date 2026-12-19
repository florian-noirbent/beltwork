import { useEffect, useRef, useState } from 'react'

/**
 * A number that glides to each new value instead of jumping, for figures the player watches
 * change, such as their credits.
 *
 * The first value shows at once. Each later value is reached over `durationMs` on an ease-out
 * curve, from wherever the shown value is. Under `prefers-reduced-motion`, and where
 * `requestAnimationFrame` is missing (tests), the value is shown at once.
 *
 * @param target The value to show.
 * @param durationMs How long a change takes.
 * @returns The value to render now, and the direction of the last change (`up`, `down` or `null`
 *   before any change), with a counter that grows on each change so a flash can replay.
 */
export function useAnimatedNumber(
  target: number,
  durationMs = 700,
): { value: number; direction: 'up' | 'down' | null; changeCount: number } {
  const [value, setValue] = useState(target)
  const [change, setChange] = useState<{ direction: 'up' | 'down' | null; count: number }>({
    direction: null,
    count: 0,
  })
  const shownRef = useRef(target)
  const previousTargetRef = useRef(target)

  useEffect(() => {
    const previous = previousTargetRef.current
    previousTargetRef.current = target
    if (previous === target) {
      return
    }
    setChange((current) => ({
      direction: target > previous ? 'up' : 'down',
      count: current.count + 1,
    }))

    const reduceMotion =
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) {
      shownRef.current = target
      setValue(target)
      return
    }

    const from = shownRef.current
    const startedAt = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / durationMs)
      const eased = 1 - Math.pow(1 - t, 3)
      const next = t >= 1 ? target : from + (target - from) * eased
      shownRef.current = next
      setValue(next)
      if (t < 1) {
        frame = window.requestAnimationFrame(step)
      }
    }
    frame = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(frame)
  }, [target, durationMs])

  return { value, direction: change.direction, changeCount: change.count }
}
