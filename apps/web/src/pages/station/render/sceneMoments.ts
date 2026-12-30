import { effectColors } from '../../../features/effects/effectsStage'
import type { StationSlotLayout } from '../slotLayout'
import type { StationCameraState } from './stationScene'

/** What happens once at a pad, drawn over the scene for a second or two. */
export type SceneMoment = {
  kind: 'ordered' | 'finished'
  slot: StationSlotLayout
  /** Such as "Level 3". It rises over a finished building. */
  label: string
  /** Of `performance.now()`. */
  startedAtMs: number
}

const DURATION_MS: Record<SceneMoment['kind'], number> = { ordered: 800, finished: 1_900 }

export function isSceneMomentOver({ kind, startedAtMs }: SceneMoment, nowMs: number): boolean {
  return nowMs - startedAtMs >= DURATION_MS[kind]
}

const easeOut = (share: number) => 1 - (1 - share) ** 3

type Pad = { x: number; y: number; halfWidth: number; halfHeight: number }

export function drawSceneMoment(
  context: CanvasRenderingContext2D,
  moment: SceneMoment,
  camera: StationCameraState,
  nowMs: number,
  /** With reduced motion only the words show, in one place. */
  isStill: boolean,
): void {
  const progress = (nowMs - moment.startedAtMs) / DURATION_MS[moment.kind]
  if (progress < 0 || progress >= 1) {
    return
  }
  const { slot } = moment
  const pad: Pad = {
    x: slot.x * camera.scale + camera.offsetX,
    y: slot.y * camera.scale + camera.offsetY,
    halfWidth: (slot.width / 2) * camera.scale,
    halfHeight: (slot.height / 2) * camera.scale,
  }
  context.save()
  if (isStill) {
    drawLabel(context, pad, 0.4, moment.label)
  } else if (moment.kind === 'ordered') {
    drawOutline(context, pad, progress)
  } else {
    drawDust(context, pad, Math.min(1, progress * 2.4))
    drawLightRing(context, pad, Math.min(1, progress * 2))
    drawLabel(context, pad, progress, moment.label)
  }
  context.restore()
}

/** An amber line runs once around the pad. */
function drawOutline(context: CanvasRenderingContext2D, pad: Pad, progress: number) {
  const corners = [
    { x: pad.x, y: pad.y - pad.halfHeight },
    { x: pad.x + pad.halfWidth, y: pad.y },
    { x: pad.x, y: pad.y + pad.halfHeight },
    { x: pad.x - pad.halfWidth, y: pad.y },
    { x: pad.x, y: pad.y - pad.halfHeight },
  ]
  const drawn = 4 * easeOut(Math.min(1, progress * 1.5))
  context.globalAlpha = Math.min(1, (1 - progress) * 3)
  context.strokeStyle = effectColors.brass
  context.shadowColor = effectColors.brass
  context.shadowBlur = 12
  context.lineWidth = 3
  context.lineJoin = 'round'
  context.beginPath()
  context.moveTo(corners[0].x, corners[0].y)
  for (let side = 0; side < 4 && drawn > side; side += 1) {
    const share = Math.min(1, drawn - side)
    const from = corners[side]
    const to = corners[side + 1]
    context.lineTo(from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share)
  }
  context.stroke()
}

const DUST_PUFFS = 14

/** Dust that the building pushes away over the deck. */
function drawDust(context: CanvasRenderingContext2D, pad: Pad, progress: number) {
  if (progress >= 1) {
    return
  }
  context.fillStyle = '#b9c4d6'
  context.globalAlpha = 0.34 * (1 - progress)
  const reach = 0.55 + 0.65 * easeOut(progress)
  for (let index = 0; index < DUST_PUFFS; index += 1) {
    const angle = (index / DUST_PUFFS) * Math.PI * 2
    const size = pad.halfWidth * (0.07 + 0.05 * ((index * 7) % 3)) * (0.6 + progress)
    context.beginPath()
    context.ellipse(
      pad.x + Math.cos(angle) * pad.halfWidth * reach,
      pad.y + Math.sin(angle) * pad.halfHeight * reach - progress * pad.halfHeight * 0.15,
      size,
      size * 0.6,
      0,
      0,
      Math.PI * 2,
    )
    context.fill()
  }
}

/** A flat ring on the deck, in the perspective of the pad. */
function drawLightRing(context: CanvasRenderingContext2D, pad: Pad, progress: number) {
  if (progress >= 1) {
    return
  }
  const reach = 0.4 + 1.3 * easeOut(progress)
  context.save()
  context.globalCompositeOperation = 'lighter'
  context.globalAlpha = 0.9 * (1 - progress)
  context.strokeStyle = effectColors.signal
  context.lineWidth = 1 + 6 * (1 - progress)
  context.beginPath()
  context.ellipse(pad.x, pad.y, pad.halfWidth * reach, pad.halfHeight * reach, 0, 0, Math.PI * 2)
  context.stroke()
  context.restore()
}

function drawLabel(context: CanvasRenderingContext2D, pad: Pad, progress: number, label: string) {
  const pop = 1 + 0.5 * Math.max(0, 1 - progress * 9)
  const size = Math.max(15, pad.halfWidth * 0.26) * pop
  const y = pad.y - pad.halfWidth * (0.75 + 0.45 * easeOut(progress))
  context.globalAlpha = Math.min(1, progress * 10, (1 - progress) * 3)
  context.font = `600 ${size}px "Space Grotesk Variable", sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.lineJoin = 'round'
  context.lineWidth = size * 0.28
  context.strokeStyle = 'rgba(6, 10, 19, 0.88)'
  context.strokeText(label, pad.x, y)
  context.fillStyle = '#ffe2ad'
  context.fillText(label, pad.x, y)
}
