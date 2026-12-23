import { useEffect, useRef } from 'react'
import { canvasPixelRatio } from './canvasPixelRatio'
import { useAnimationLoop } from './useAnimationLoop'

type AnimatedLayerProps = {
  /** Size of the layer, in CSS pixels. */
  width: number
  height: number
  /** Draws one frame, in CSS pixels, on a cleared canvas (`useAnimationLoop` gives the time). */
  draw: (context: CanvasRenderingContext2D, timeMs: number) => void
  className?: string
}

/**
 * A decorative canvas that animates on its own clock, over or under a canvas that redraws only when
 * its state changes. It lets the pointer through and is hidden from assistive technology.
 */
export function AnimatedLayer({ width, height, draw, className = '' }: AnimatedLayerProps) {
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
    const ratio = canvasPixelRatio()
    const pixelWidth = Math.round(width * ratio)
    const pixelHeight = Math.round(height * ratio)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    draw(context, timeMs)
  })

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 block h-full w-full ${className}`}
    />
  )
}
