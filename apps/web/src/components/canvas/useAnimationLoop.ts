import { useEffect, useLayoutEffect, useRef } from 'react'

/** Where the layer looks. */
export type LayerCamera = { scale: number; offsetX: number; offsetY: number }

/**
 * Calls `draw` at most `maxFps` times a second while the page is visible. Under
 * `prefers-reduced-motion` its clock stays at 0, so nothing moves on its own, and the loop slows down.
 *
 * With a `camera`, it also draws at once when the camera moves, whatever the cap, so the layer does
 * not trail the scene that it lies over. The scene must draw in a layout effect too.
 */
export function useAnimationLoop(
  draw: (timeMs: number) => void,
  { maxFps = 30, camera }: { maxFps?: number; camera?: LayerCamera } = {},
): void {
  const drawRef = useRef(draw)
  /** Set while the loop runs. */
  const drawNowRef = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    drawRef.current = draw
  })

  useLayoutEffect(() => {
    drawNowRef.current?.()
  }, [camera?.scale, camera?.offsetX, camera?.offsetY])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const minFrameMs = 1000 / (reduceMotion ? 8 : maxFps)
    const startedAt = performance.now()
    let lastFrameAt = -Infinity
    let frame = 0
    const drawAt = (now: number) => {
      lastFrameAt = now
      drawRef.current(reduceMotion ? 0 : now - startedAt)
    }
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick)
      if (document.hidden || now - lastFrameAt < minFrameMs) {
        return
      }
      drawAt(now)
    }
    frame = window.requestAnimationFrame(tick)
    drawNowRef.current = () => drawAt(performance.now())
    return () => {
      window.cancelAnimationFrame(frame)
      drawNowRef.current = null
    }
  }, [maxFps])
}
