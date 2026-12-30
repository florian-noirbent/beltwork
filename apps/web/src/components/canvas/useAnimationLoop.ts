import { useEffect, useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '../../features/effects/motionPreference'

/** With reduced motion the layers only follow changes of the game. */
const REDUCED_FPS = 8

/** Where the layer looks. */
export type LayerCamera = { scale: number; offsetX: number; offsetY: number }

/** The camera and the size of the layer in CSS pixels. */
export type LayerView = LayerCamera & { width: number; height: number }

/**
 * Calls `draw` at most `maxFps` times a second while the page is visible. With reduced motion
 * (`prefersReducedMotion`) its clock stays at 0, so nothing moves on its own, and the loop slows down.
 *
 * With a `view`, it also draws at once when the view changes, whatever the cap, so the layer does
 * not trail the scene that it lies over. The scene must draw in a layout effect too.
 */
export function useAnimationLoop(
  draw: (timeMs: number) => void,
  { maxFps = 30, view }: { maxFps?: number; view?: LayerView } = {},
): void {
  const drawRef = useRef(draw)
  /** Set while the loop runs. */
  const drawNowRef = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    drawRef.current = draw
  })

  useLayoutEffect(() => {
    drawNowRef.current?.()
  }, [view?.scale, view?.offsetX, view?.offsetY, view?.width, view?.height])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return
    }
    const startedAt = performance.now()
    let lastFrameAt = -Infinity
    let frame = 0
    const drawAt = (now: number) => {
      lastFrameAt = now
      drawRef.current(prefersReducedMotion() ? 0 : now - startedAt)
    }
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick)
      const sinceLastMs = now - lastFrameAt
      if (document.hidden || sinceLastMs < 1000 / maxFps) {
        return
      }
      if (sinceLastMs < 1000 / REDUCED_FPS && prefersReducedMotion()) {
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
