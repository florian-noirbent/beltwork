import type { StationSlotEntity } from '../panels/types'
import type { StationCameraState } from './stationScene'

/**
 * The light layer of the station, drawn on its own canvas over the scene and animated on its own
 * clock: each empty pad breathes a faint cyan, the pad under the pointer gets a ring of light, and
 * the selected pad a dashed ring that runs slowly around it. It is decoration; the
 * scene canvas (`stationScene.ts`) carries everything the player needs.
 */

export type StationFxFrame = {
  width: number
  height: number
  camera: StationCameraState
  entities: readonly StationSlotEntity[]
  hoveredSlotIndex: number | null
  selectedSlotIndex: number | null
  /** Milliseconds since the layer started; frozen at 0 when motion is reduced. */
  timeMs: number
}

/** Size of the lit diamond against the slot box: the pad art fills about this share of it. */
const PAD_SHARE = 0.86

export function drawStationFxFrame(context: CanvasRenderingContext2D, frame: StationFxFrame) {
  const { width, height, camera, entities, timeMs } = frame
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, width, height)

  for (const entity of entities) {
    const { slot } = entity
    const x = slot.x * camera.scale + camera.offsetX
    const y = slot.y * camera.scale + camera.offsetY
    const radiusX = (slot.width / 2) * PAD_SHARE * camera.scale
    const radiusY = (slot.height / 2) * PAD_SHARE * camera.scale
    const isHovered = frame.hoveredSlotIndex === slot.slotIndex
    const isSelected = frame.selectedSlotIndex === slot.slotIndex

    if (entity.kind === 'empty_slot' && !isHovered && !isSelected) {
      // Each pad breathes on its own phase, so the deck shimmers instead of blinking.
      const breath = 0.5 + 0.5 * Math.sin(timeMs / 1100 + slot.slotIndex * 1.7)
      drawBaseGlow(context, x, y, radiusX * 0.9, radiusY * 0.9, 0.05 + 0.08 * breath)
      continue
    }

    // A building covers its pad, and the scene already lifts and lights it: only pads get rings.
    if (entity.kind === 'empty_slot' && (isHovered || isSelected)) {
      drawBaseGlow(context, x, y, radiusX, radiusY, isSelected ? 0.26 : 0.2)
      context.save()
      context.strokeStyle = `rgba(129, 231, 237, ${isSelected ? 0.85 : 0.55})`
      context.lineWidth = isSelected ? 1.8 : 1.2
      if (isSelected) {
        context.setLineDash([10, 7])
        context.lineDashOffset = -timeMs / 40
      }
      context.shadowColor = 'rgba(91, 224, 230, 0.8)'
      context.shadowBlur = 8
      context.lineJoin = 'round'
      // The pads are isometric squares: the ring follows the diamond of the pad.
      context.beginPath()
      context.moveTo(x, y - radiusY)
      context.lineTo(x + radiusX, y)
      context.lineTo(x, y + radiusY)
      context.lineTo(x - radiusX, y)
      context.closePath()
      context.stroke()
      context.restore()
    }
  }
}

function drawBaseGlow(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  alpha: number,
) {
  context.save()
  context.translate(x, y)
  context.scale(1, radiusY / radiusX)
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, radiusX)
  gradient.addColorStop(0, `rgba(91, 224, 230, ${alpha})`)
  gradient.addColorStop(1, 'rgba(91, 224, 230, 0)')
  context.fillStyle = gradient
  context.beginPath()
  context.arc(0, 0, radiusX, 0, Math.PI * 2)
  context.fill()
  context.restore()
}
