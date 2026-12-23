import { useEffect, useRef } from 'react'
import { useAnimationLoop } from '../../components/canvas/useAnimationLoop'
import { drawStationFxFrame, type StationFxFrame } from './render/stationFx'

/**
 * The light layer over the station scene (`render/stationFx.ts`). It lets the pointer through and
 * is hidden from assistive technology.
 */
export function StationFxCanvas({ frame }: { frame: Omit<StationFxFrame, 'timeMs'> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const contextRef = useRef<CanvasRenderingContext2D | null>(null)
  // The context is taken once, when the canvas mounts, not on every frame.
  useEffect(() => {
    contextRef.current = canvasRef.current?.getContext('2d') ?? null
  }, [])

  useAnimationLoop((timeMs) => {
    const canvas = canvasRef.current
    const context = contextRef.current
    // A context without gradients is a test double: there is nothing to see.
    if (!canvas || !context || typeof context.createRadialGradient !== 'function') {
      return
    }
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width
      canvas.height = frame.height
    }
    drawStationFxFrame(context, { ...frame, timeMs })
  })

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block h-full w-full"
    />
  )
}
