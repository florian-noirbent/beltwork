import { useEffect, useRef } from 'react'

/**
 * Calls `draw` at most `maxFps` times a second while the page is visible. Under
 * `prefers-reduced-motion` its clock stays at 0 and the loop slows down, so a layer still follows
 * the camera but nothing moves on its own.
 */
export function useAnimationLoop(draw: (timeMs: number) => void, maxFps = 30): void {
  const drawRef = useRef(draw)
  useEffect(() => {
    drawRef.current = draw
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const minFrameMs = 1000 / (reduceMotion ? 8 : maxFps)
    const startedAt = performance.now()
    let lastFrameAt = -Infinity
    let frame = 0
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick)
      if (document.hidden || now - lastFrameAt < minFrameMs) {
        return
      }
      lastFrameAt = now
      drawRef.current(reduceMotion ? 0 : now - startedAt)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [maxFps])
}
