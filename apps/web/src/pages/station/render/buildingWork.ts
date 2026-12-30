import type { StationSlotEntity } from '../panels/types'
import type { StationCameraState } from './stationScene'

/** What shows, as long as it lasts, that work goes on at a building. Nothing of it with `timeMs` 0. */

const SCAN_PERIOD_MS = 3_600
const WELD_PERIOD_MS = 2_300
/** A burst of sparks takes this share of the period, and the welder rests for the others. */
const WELD_SHARE = 0.3
const WELD_SPARKS = 7
const HAZE_PERIOD_MS = 3_000
const HAZE_WISPS = 3

/** Repeats itself for the same seed, from 0 to 1. */
function noise(seed: number): number {
  const value = Math.sin(seed * 127.1) * 43_758.5453
  return value - Math.floor(value)
}

export function drawBuildingWork(
  context: CanvasRenderingContext2D,
  entity: Extract<StationSlotEntity, { kind: 'building_slot' }>,
  camera: StationCameraState,
  timeMs: number,
): void {
  if (timeMs === 0) {
    return
  }
  const { slot, building } = entity
  const at = {
    x: slot.x * camera.scale + camera.offsetX,
    y: slot.y * camera.scale + camera.offsetY,
  }
  const halfWidth = (slot.width / 2) * camera.scale
  // The buildings of a station do not work in step.
  const time = timeMs + slot.slotIndex * 700
  context.save()
  if (building.status !== 'idle') {
    drawScanLine(context, at, halfWidth, slot.height / slot.width, time)
    drawWelding(context, at, halfWidth, time, slot.slotIndex)
  } else if (building.factoryJob?.status === 'running') {
    drawHaze(context, at, halfWidth, time)
  }
  context.restore()
}

type Point = { x: number; y: number }

/** A line of light in the shape of the pad, which climbs along the building. */
function drawScanLine(
  context: CanvasRenderingContext2D,
  at: Point,
  halfWidth: number,
  flatness: number,
  timeMs: number,
) {
  const share = (timeMs % SCAN_PERIOD_MS) / SCAN_PERIOD_MS
  const y = at.y - halfWidth * 1.05 * share
  const width = halfWidth * 0.86
  context.globalAlpha = 0.55 * Math.sin(share * Math.PI)
  context.strokeStyle = '#ffd98a'
  context.lineWidth = 1.6
  context.beginPath()
  // The front of the diamond: the back lies behind the building.
  context.moveTo(at.x - width, y)
  context.lineTo(at.x, y + width * flatness)
  context.lineTo(at.x + width, y)
  context.stroke()
}

/** Each burst welds at another place and glows evenly, so that it never flickers. */
function drawWelding(
  context: CanvasRenderingContext2D,
  at: Point,
  halfWidth: number,
  timeMs: number,
  seed: number,
) {
  const share = (timeMs % WELD_PERIOD_MS) / WELD_PERIOD_MS / WELD_SHARE
  if (share >= 1) {
    return
  }
  const burst = Math.floor(timeMs / WELD_PERIOD_MS) * 13 + seed
  const point = {
    x: at.x + (noise(burst) - 0.5) * halfWidth,
    y: at.y - halfWidth * (0.05 + 0.55 * noise(burst + 1)),
  }
  const power = Math.sin(share * Math.PI)
  context.globalCompositeOperation = 'lighter'
  context.globalAlpha = 0.85 * power
  const radius = halfWidth * 0.3
  const light = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius)
  light.addColorStop(0, '#ffffff')
  light.addColorStop(0.2, '#9fe9ff')
  light.addColorStop(1, '#9fe9ff00')
  context.fillStyle = light
  context.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2)

  context.strokeStyle = '#ffd27a'
  context.lineWidth = Math.max(1, halfWidth * 0.014)
  context.lineCap = 'round'
  context.beginPath()
  for (let index = 0; index < WELD_SPARKS; index += 1) {
    // Each spark flies out and falls, again and again while the burst lasts.
    const flight = (share * 2.2 + index / WELD_SPARKS) % 1
    const angle = -Math.PI * (0.1 + 0.8 * noise(burst + index * 3))
    const speed = halfWidth * (0.3 + 0.25 * noise(burst + index * 5))
    const x = (t: number) => point.x + Math.cos(angle) * speed * t
    const y = (t: number) => point.y + Math.sin(angle) * speed * t + halfWidth * 0.5 * t * t
    context.moveTo(x(Math.max(0, flight - 0.12)), y(Math.max(0, flight - 0.12)))
    context.lineTo(x(flight), y(flight))
  }
  context.stroke()
}

/** Warm air over a running factory. */
function drawHaze(context: CanvasRenderingContext2D, at: Point, halfWidth: number, timeMs: number) {
  context.strokeStyle = '#ffdfae'
  context.lineWidth = halfWidth * 0.045
  context.lineCap = 'round'
  for (let index = 0; index < HAZE_WISPS; index += 1) {
    const share = (timeMs / HAZE_PERIOD_MS + index / HAZE_WISPS) % 1
    const x = at.x + (index - 1) * halfWidth * 0.22
    const y = at.y - halfWidth * (0.72 + 0.42 * share)
    const sway = Math.sin(timeMs / 420 + index * 2) * halfWidth * 0.05
    context.globalAlpha = 0.16 * Math.sin(share * Math.PI)
    context.beginPath()
    context.moveTo(x, y)
    context.quadraticCurveTo(x + sway, y - halfWidth * 0.07, x, y - halfWidth * 0.14)
    context.quadraticCurveTo(x - sway, y - halfWidth * 0.21, x, y - halfWidth * 0.28)
    context.stroke()
  }
}
