import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '../../features/effects/motionPreference'
import type { CameraView } from './useCanvasCamera'

const GLIDE_MS = 380

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)

/**
 * Moves the camera to another place of the scene, at the same scale. The page stops it as soon as
 * the player moves the camera. With reduced motion the camera is there at once.
 */
export function useViewGlide(setView: (view: CameraView) => void) {
  const setViewRef = useRef(setView)
  useLayoutEffect(() => {
    setViewRef.current = setView
  })
  const frameRef = useRef(0)

  const stopGlide = useCallback(() => cancelAnimationFrame(frameRef.current), [])
  useEffect(() => stopGlide, [stopGlide])

  const glide = useCallback(
    (from: CameraView, to: CameraView['offset']) => {
      stopGlide()
      let startedAtMs: number | null = null
      const step = (nowMs: number) => {
        startedAtMs ??= nowMs
        const share = prefersReducedMotion() ? 1 : Math.min(1, (nowMs - startedAtMs) / GLIDE_MS)
        const done = easeInOut(share)
        setViewRef.current({
          scale: from.scale,
          offset: {
            x: from.offset.x + (to.x - from.offset.x) * done,
            y: from.offset.y + (to.y - from.offset.y) * done,
          },
        })
        if (share < 1) {
          frameRef.current = requestAnimationFrame(step)
        }
      }
      frameRef.current = requestAnimationFrame(step)
    },
    [stopGlide],
  )

  return { glide, stopGlide }
}
