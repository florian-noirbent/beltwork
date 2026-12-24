import { useEffect, useRef, useState } from 'react'

/**
 * A number that glides to each new value. The first value shows at once, and so does every value
 * under `prefers-reduced-motion`.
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
