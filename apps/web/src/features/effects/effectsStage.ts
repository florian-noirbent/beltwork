import { loadImage, sharedImages } from '../../pages/render/loadImage'
import { prefersReducedMotion } from './motionPreference'

/** In CSS pixels of the window. */
export type StagePoint = { x: number; y: number }

/** `progress` runs from 0 to 1. */
export type StageEffect = {
  delayMs?: number
  durationMs: number
  draw: (context: CanvasRenderingContext2D, progress: number) => void
  onEnd?: () => void
}

type Stage = (effect: StageEffect) => void

/** The canvas over the page, while the shell is mounted (`EffectsLayer`). */
let stage: Stage | null = null

export function openStage(next: Stage): () => void {
  stage = next
  return () => {
    if (stage === next) {
      stage = null
    }
  }
}

/** The effects are decoration: without a stage, or with reduced motion, nothing plays. */
function play(effect: StageEffect): boolean {
  if (stage === null || document.hidden || prefersReducedMotion()) {
    return false
  }
  stage(effect)
  return true
}

export const effectColors = {
  signal: '#5be0e6',
  brass: '#f2b65e',
  mint: '#5ad6a0',
  coral: '#f2777a',
} as const

const easeOut = (t: number) => 1 - (1 - t) ** 3
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)

type SparkOptions = {
  color: string
  count?: number
  /** How far they fly, in pixels. */
  reach?: number
  delayMs?: number
}

/** Short bright lines that fly out of a point and fade. */
export function playSparks(at: StagePoint, options: SparkOptions): void {
  const { color, count = 12, reach = 46, delayMs } = options
  const sparks = Array.from({ length: count }, (_, index) => ({
    angle: ((index + Math.random() * 0.7) / count) * Math.PI * 2,
    reach: reach * (0.5 + Math.random() * 0.5),
    width: 1 + Math.random() * 1.6,
  }))
  play({
    delayMs,
    durationMs: 620,
    draw: (context, progress) => {
      const head = easeOut(progress)
      const tail = easeOut(Math.max(0, progress - 0.16))
      context.globalCompositeOperation = 'lighter'
      context.globalAlpha = 1 - progress ** 2
      context.strokeStyle = color
      context.lineCap = 'round'
      for (const spark of sparks) {
        const x = Math.cos(spark.angle) * spark.reach
        const y = Math.sin(spark.angle) * spark.reach
        context.lineWidth = spark.width
        context.beginPath()
        context.moveTo(at.x + x * tail, at.y + y * tail)
        context.lineTo(at.x + x * head, at.y + y * head)
        context.stroke()
      }
    },
  })
}

/** A tick that draws itself and floats up. */
export function playTick(at: StagePoint): void {
  play({
    durationMs: 750,
    draw: (context, progress) => {
      const y = at.y - 14 * easeOut(progress)
      context.globalAlpha = Math.min(1, (1 - progress) * 3)
      context.fillStyle = 'rgba(11, 18, 32, 0.85)'
      context.strokeStyle = effectColors.mint
      context.lineWidth = 1.5
      context.beginPath()
      context.arc(at.x, y, 13 * easeOut(Math.min(1, progress * 5)), 0, Math.PI * 2)
      context.fill()
      context.stroke()
      // The two strokes of the tick are 5.7 and 11.3 pixels long.
      const length = 17 * easeOut(Math.min(1, Math.max(0, progress * 3.5 - 0.25)))
      const down = Math.min(1, length / 5.7)
      const up = Math.min(1, Math.max(0, (length - 5.7) / 11.3))
      if (down <= 0) {
        return
      }
      context.lineWidth = 2.4
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.beginPath()
      context.moveTo(at.x - 6, y)
      context.lineTo(at.x - 6 + 4 * down, y + 4 * down)
      if (up > 0) {
        context.lineTo(at.x - 2 + 8 * up, y + 4 - 8 * up)
      }
      context.stroke()
    },
  })
}

/** Words that rise from a point and fade, such as "+1,240". */
export function playFloatingText(at: StagePoint, text: string, color: string, delayMs = 0): void {
  play({
    delayMs,
    durationMs: 1300,
    draw: (context, progress) => {
      const size = 15 * (1 + 0.35 * Math.max(0, 1 - progress * 6))
      context.globalAlpha = Math.min(1, progress * 8, (1 - progress) * 2.5)
      context.font = `600 ${size}px "Space Grotesk Variable", sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.lineWidth = 4
      context.lineJoin = 'round'
      context.strokeStyle = 'rgba(6, 10, 19, 0.85)'
      const y = at.y - 20 * easeOut(progress)
      context.strokeText(text, at.x, y)
      context.fillStyle = color
      context.fillText(text, at.x, y)
    },
  })
}

type FlightOptions = {
  from: StagePoint
  to: StagePoint
  /** The address of an image, or `null` for a credit. */
  imagePath: string | null
  count?: number
  delayMs?: number
  /** The last one is there. */
  onArrive?: () => void
}

/** Icons that fly one after the other along an arc, each with a fading trail. */
export function playFlight(options: FlightOptions): void {
  const { from, to, imagePath, count = 5, delayMs = 0, onArrive } = options
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const durationMs = Math.min(850, 420 + distance * 0.5)
  for (let index = 0; index < count; index += 1) {
    const side = (index % 2 === 0 ? 1 : -1) * (0.12 + Math.random() * 0.14)
    const bend = {
      x: (from.x + to.x) / 2 - (to.y - from.y) * side,
      y: (from.y + to.y) / 2 + (to.x - from.x) * side,
    }
    const pointAt = (share: number) => {
      const t = easeInOut(Math.max(0, share))
      const rest = 1 - t
      return {
        x: rest * rest * from.x + 2 * rest * t * bend.x + t * t * to.x,
        y: rest * rest * from.y + 2 * rest * t * bend.y + t * t * to.y,
      }
    }
    play({
      delayMs: delayMs + index * 70,
      durationMs,
      onEnd: index === count - 1 ? onArrive : undefined,
      draw: (context, progress) => {
        context.save()
        context.globalCompositeOperation = 'lighter'
        context.fillStyle = imagePath === null ? effectColors.brass : effectColors.signal
        for (let step = 1; step <= 6; step += 1) {
          const dot = pointAt(progress - step * 0.035)
          context.globalAlpha = 0.32 * (1 - step / 7)
          context.beginPath()
          context.arc(dot.x, dot.y, 5 * (1 - step / 8), 0, Math.PI * 2)
          context.fill()
        }
        context.restore()
        const size = 20 * (1 + 0.35 * Math.sin(progress * Math.PI))
        context.globalAlpha = Math.min(1, progress * 8)
        drawIcon(context, pointAt(progress), size, imagePath)
      },
    })
  }
}

function drawIcon(
  context: CanvasRenderingContext2D,
  at: StagePoint,
  size: number,
  imagePath: string | null,
) {
  if (imagePath !== null) {
    const image = loadImage(imagePath, sharedImages)
    if (image.complete && image.naturalWidth > 0) {
      context.drawImage(image, at.x - size / 2, at.y - size / 2, size, size)
    }
    return
  }
  context.fillStyle = effectColors.brass
  context.strokeStyle = '#fdefd5'
  context.lineWidth = 1.2
  context.beginPath()
  context.arc(at.x, at.y, size * 0.36, 0, Math.PI * 2)
  context.fill()
  context.stroke()
  context.beginPath()
  context.arc(at.x, at.y, size * 0.17, 0.7, Math.PI * 2 - 0.7)
  context.stroke()
}
