import { useEffect, useRef, useState } from 'react'
import type { StationCameraState } from '../station/render/stationScene'
import { getFittingView, stationImageSize } from '../station/slotLayout'

type StageView = { width: number; height: number; camera: StationCameraState }

/**
 * Measures a canvas that covers `canvasAreaRef` and fits the station into `stageRef`, an element
 * inside it. The layout places the station, and the ships and asteroids still cross the whole area.
 */
export function useStageView() {
  const canvasAreaRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [view, setView] = useState<StageView | null>(null)

  useEffect(() => {
    const canvasArea = canvasAreaRef.current
    const stage = stageRef.current
    if (!canvasArea || !stage) {
      return
    }
    const measure = () => {
      const area = canvasArea.getBoundingClientRect()
      const target = stage.getBoundingClientRect()
      const { scale, offset } = getFittingView(target, stationImageSize)
      setView({
        width: Math.max(1, Math.round(area.width)),
        height: Math.max(1, Math.round(area.height)),
        camera: {
          scale,
          offsetX: target.left - area.left + offset.x,
          offsetY: target.top - area.top + offset.y,
        },
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvasArea)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  return { canvasAreaRef, stageRef, view }
}
