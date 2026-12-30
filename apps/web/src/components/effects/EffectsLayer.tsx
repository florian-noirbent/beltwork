import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { rememberPresses } from '../../features/effects/actionFeedback'
import { openStage, type StageEffect } from '../../features/effects/effectsStage'
import { canvasPixelRatio } from '../canvas/canvasPixelRatio'

type PlayingEffect = StageEffect & { startsAtMs: number }

/**
 * The canvas over the whole window on which the short effects play: sparks, ticks and flying icons.
 * It draws only while one plays. It is decoration, so assistive technology does not see it.
 */
export function EffectsLayer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => rememberPresses(), [])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') ?? null
    if (canvas === null || context === null) {
      return
    }
    let playing: PlayingEffect[] = []
    let frame = 0

    const drawFrame = (nowMs: number) => {
      const ratio = canvasPixelRatio()
      const width = Math.round(window.innerWidth * ratio)
      const height = Math.round(window.innerHeight * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, width, height)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)

      const ended: PlayingEffect[] = []
      for (const effect of playing) {
        const elapsedMs = nowMs - effect.startsAtMs
        if (elapsedMs >= effect.durationMs) {
          ended.push(effect)
        } else if (elapsedMs >= 0) {
          context.save()
          effect.draw(context, elapsedMs / effect.durationMs)
          context.restore()
        }
      }
      playing = playing.filter((effect) => !ended.includes(effect))
      // One that ends may start another, which joins the list.
      ended.forEach((effect) => effect.onEnd?.())
      frame = playing.length > 0 ? requestAnimationFrame(drawFrame) : 0
    }

    const closeStage = openStage((effect) => {
      playing.push({ ...effect, startsAtMs: performance.now() + (effect.delayMs ?? 0) })
      if (frame === 0) {
        frame = requestAnimationFrame(drawFrame)
      }
    })
    return () => {
      closeStage()
      cancelAnimationFrame(frame)
    }
  }, [])

  return createPortal(
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="effects-layer"
      className="pointer-events-none fixed inset-0 z-[80] h-full w-full"
    />,
    document.body,
  )
}
