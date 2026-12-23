import { useEffect, useMemo, useRef } from 'react'
import { useAnimationLoop } from '../../components/canvas/useAnimationLoop'
import {
  createNebula,
  createStarLayers,
  drawAmbientFrame,
  type AmbientFrame,
} from './render/ambient'

type MapAmbientCanvasProps = {
  /** The latest frame to draw: the view, the scan area and the entities to glow under. */
  frame: Omit<AmbientFrame, 'timeMs'>
}

/**
 * The ambient layer under the map canvas (`render/ambient.ts`): it animates on its own clock, so
 * the main canvas redraws only when the game state or the view changes. It is decorative and
 * hidden from assistive technology.
 */
export function MapAmbientCanvas({ frame }: MapAmbientCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const contextRef = useRef<CanvasRenderingContext2D | null>(null)
  // The context is taken once, when the canvas mounts, not on every frame.
  useEffect(() => {
    contextRef.current = canvasRef.current?.getContext('2d') ?? null
  }, [])
  const stars = useMemo(() => createStarLayers(), [])
  const nebula = useMemo(() => createNebula(), [])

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
    drawAmbientFrame(context, { ...frame, timeMs }, stars, nebula)
  })

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 block h-full w-full"
    />
  )
}
