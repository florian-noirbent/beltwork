import type { BuildingRow } from '../../../types/app'
import { loadImage } from '../../render/loadImage'
import type { StationSlotEntity } from '../panels/types'
import { ISO_RATIO, RING_HEIGHT, STATION_UNIT_PX, stationPoint } from '../slotLayout'
import { controlTower, shipSprites, stationDecorations } from '../stationArt'
import type { BerthSide, BerthVisit } from '../stationShips'
import type { BuildingMotion } from './buildingMotion'
import { drawBuildingWork } from './buildingWork'
import { drawSceneMoment, type SceneMoment } from './sceneMoments'
import { spriteRect } from './spriteRect'
import type { StationCameraState } from './stationScene'

/**
 * What moves on the station, drawn on its own canvas over the scene. The status lamp of a building
 * is amber while it is constructed or upgraded, red while its factory is blocked, bright cyan while
 * it produces and faint cyan otherwise. A docked rig blinks yellow: it waits for an assignment.
 * A docked freighter glows purple, slowly: it is ready for a trip. `WaitingShipNote` says both. The
 * control tower blinks green while the player can pick a help crate, which its tooltip says, and
 * the panels say the rest in words, so nothing depends on this layer.
 */

export type StationFxFrame = {
  camera: StationCameraState
  entities: readonly StationSlotEntity[]
  hoveredSlotIndex: number | null
  selectedSlotIndex: number | null
  /** The player can pick a help crate. */
  isHelpReady: boolean
  visits: readonly BerthVisit[]
  moments: Iterable<SceneMoment>
  /** Lamps and sparks go with a building that moves. */
  motion?: BuildingMotion
  /** Since the layer started; frozen at 0 when motion is reduced. */
  timeMs: number
}

const CYAN = '#5be0e6'
const AMBER = '#ffbf57'
const RED = '#ff5d5d'
const GREEN = '#54e39a'
const YELLOW = '#ffe14a'
const PURPLE = '#a964ff'

/** Fast enough to call the player, below the three flashes a second that can harm (WCAG 2.3.1). */
const WAITING_BLINK_MS = 500

/** Of the control tower while help crates are ready: as a beacon. */
const HELP_BLINK_MS = 1200

/** Calmer than the rig's blink: a trip to the market can wait. */
const READY_PULSE_MS = 4000

/** The middle of each landing pad, in grid units. */
const BERTHS: Readonly<Record<BerthSide, { x: number; y: number; z: number }>> = {
  left: { x: -13.6, y: 6.4, z: -0.95 },
  right: { x: 13.6, y: 6.4, z: -0.95 },
}

/** In grid units: ships settle on the pad as they stop. */
const MAX_LIFT = 1

/** The windows painted on the platform's wall: grid x, drop below the middle, size, colour. */
const WINDOWS: ReadonlyArray<readonly [x: number, drop: number, size: number, color: string]> = [
  [-9.9, 6.55, 0.35, CYAN],
  [-7, 7.66, 0.53, AMBER],
  [-2.98, 7.66, 0.45, CYAN],
  [0.98, 7.65, 0.49, AMBER],
  [5.05, 7.66, 0.45, CYAN],
  [9.78, 6.73, 0.4, CYAN],
  [11.4, 5.71, 0.32, AMBER],
]

/** Lit for the share `duty` of each period. */
function isLit(timeMs: number, periodMs: number, duty: number, phase = 0): boolean {
  return (timeMs / periodMs + phase) % 1 < duty
}

export function drawStationFxFrame(
  context: CanvasRenderingContext2D,
  frame: StationFxFrame,
  images: Map<string, HTMLImageElement>,
) {
  const { camera, timeMs } = frame
  const unit = STATION_UNIT_PX * camera.scale
  const toCanvas = (point: { x: number; y: number }) => ({
    x: point.x * camera.scale + camera.offsetX,
    y: point.y * camera.scale + camera.offsetY,
  })
  const lamp = (x: number, y: number, z: number, color: string, power: number) =>
    drawLamp(context, toCanvas(stationPoint(x, y, z)), unit, color, power)

  WINDOWS.forEach(([x, drop, size, color], index) => {
    const flicker = 0.28 + 0.1 * Math.sin(timeMs / 1100 + index * 1.9)
    const point = toCanvas(stationPoint(x, 0, -drop))
    drawGlow(context, point, unit * (0.4 + size * 1.6), color, flicker)
  })

  // As on a ship: red to port, green to starboard, in a slow double blink.
  const navigation = isLit(timeMs, 4000, 0.05) || isLit(timeMs, 4000, 0.05, 0.9) ? 1 : 0.1
  lamp(-16, 2.6, -0.5, RED, navigation)
  lamp(16, 2.6, -0.5, GREEN, navigation)
  drawDecorationLamps(context, frame, images)

  for (const entity of frame.entities) {
    drawPadRing(context, entity, frame)
    if (entity.kind === 'building_slot') {
      const moved = frame.motion?.offsetOf(entity) ?? { x: 0, y: 0 }
      context.save()
      context.translate(moved.x * camera.scale, moved.y * camera.scale)
      drawBuildingWork(context, entity, camera, timeMs)
      const { color, power } = buildingLamp(entity.building, timeMs, entity.slot.slotIndex)
      const front = toCanvas({
        x: entity.slot.x,
        y: entity.slot.y + entity.slot.height * 0.46,
      })
      drawLamp(context, front, unit, color, power)
      context.restore()
    }
  }

  for (const side of ['left', 'right'] as const) {
    const visit = frame.visits.find((candidate) => candidate.berth === side)
    const sign = side === 'left' ? -1 : 1
    const isMoving = visit !== undefined && visit.state !== 'docked'
    const call = visit && waitingCall(visit, timeMs)
    const color = visit === undefined ? CYAN : call ? call.color : isMoving ? AMBER : GREEN
    const lit = call ? call.power : isMoving && !isLit(timeMs, 900, 0.5) ? 0 : 1
    const power = visit === undefined ? 0.3 : 0.1 + 0.7 * lit
    lamp(sign * 12.9, 6.9, -0.9, color, power)
    lamp(sign * 14.2, 5.6, -0.9, color, power)
  }
  for (const visit of frame.visits) {
    drawShip(context, visit, camera, images, waitingCall(visit, timeMs))
  }
  for (const moment of frame.moments) {
    drawSceneMoment(context, moment, camera, performance.now(), timeMs === 0)
  }
}

type WaitingCall = {
  color: string
  /** From 0 to 1, where the clock stands at 0 under reduced motion: lit. */
  power: number
  /** Opacity of the glow over the ship at full power. */
  glow: number
}

/** How a docked ship shows that the player can send it out, or `null` for any other ship. */
export function waitingCall(
  { ship, state }: Pick<BerthVisit, 'ship' | 'state'>,
  timeMs: number,
): WaitingCall | null {
  if (state !== 'docked' || ship === 'shuttle') {
    return null
  }
  return ship === 'rig'
    ? { color: YELLOW, power: isLit(timeMs, WAITING_BLINK_MS, 0.5) ? 1 : 0, glow: 0.55 }
    : {
        color: PURPLE,
        power: 0.5 + 0.5 * Math.cos((timeMs / READY_PULSE_MS) * Math.PI * 2),
        glow: 0.4,
      }
}

/** The middle of the ship's landing pad on the canvas, and how wide the ship is, in pixels. */
export function waitingShipPlace(
  ship: 'rig' | 'freighter',
  camera: StationCameraState,
): {
  x: number
  y: number
  width: number
} {
  const { x, y, z } = BERTHS[ship === 'rig' ? 'left' : 'right']
  const ground = stationPoint(x, y, z)
  return {
    x: ground.x * camera.scale + camera.offsetX,
    y: ground.y * camera.scale + camera.offsetY,
    width: shipSprites[ship].widthUnits * STATION_UNIT_PX * camera.scale,
  }
}

/** Lit where the clock stands at 0 under reduced motion. */
export function helpCallPower(timeMs: number): number {
  return isLit(timeMs, HELP_BLINK_MS, 0.5) ? 1 : 0
}

export function buildingLamp(
  building: Pick<BuildingRow, 'status' | 'factoryJob'>,
  timeMs: number,
  phase: number,
): { color: string; power: number } {
  if (building.status !== 'idle') {
    return { color: AMBER, power: isLit(timeMs, 1400, 0.5) ? 1 : 0.15 }
  }
  if (building.factoryJob?.status === 'blocked') {
    return { color: RED, power: isLit(timeMs, 2200, 0.6) ? 0.9 : 0.25 }
  }
  if (building.factoryJob?.status === 'running') {
    return { color: CYAN, power: 0.75 + 0.2 * Math.sin(timeMs / 450 + phase) }
  }
  return { color: CYAN, power: 0.3 }
}

function drawDecorationLamps(
  context: CanvasRenderingContext2D,
  { camera, timeMs, isHelpReady }: StationFxFrame,
  images: Map<string, HTMLImageElement>,
) {
  stationDecorations.forEach((decoration, index) => {
    const { lamp } = decoration
    if (!lamp) {
      return
    }
    // The image gives the proportions the lamp's place is measured in.
    const image = loadImage(decoration.path, images)
    if (!image.complete || image.naturalWidth <= 0) {
      return
    }
    const ground = stationPoint(decoration.position.x, decoration.position.y, RING_HEIGHT)
    const rect = spriteRect(decoration, ground, image, camera)
    const point = { x: rect.x + lamp.x * rect.width, y: rect.y + lamp.y * rect.height }
    if (decoration === controlTower && isHelpReady) {
      const power = helpCallPower(timeMs)
      const unit = STATION_UNIT_PX * camera.scale
      const middle = { x: rect.x + rect.width / 2, y: rect.y + rect.height * 0.4 }
      drawGlow(context, middle, rect.height * 0.55, GREEN, 0.6 * power)
      drawGlow(context, point, unit * 1.8, GREEN, 0.8 * power)
      drawLamp(context, point, unit * 1.6, GREEN, power)
      return
    }
    const power = isLit(timeMs, lamp.periodMs, lamp.duty, index * 0.37) ? 1 : 0.1
    drawLamp(context, point, STATION_UNIT_PX * camera.scale, lamp.color, power)
  })
}

/** The selected pad has dashes that run around it. */
function drawPadRing(
  context: CanvasRenderingContext2D,
  { slot }: StationSlotEntity,
  { camera, hoveredSlotIndex, selectedSlotIndex, timeMs }: StationFxFrame,
) {
  const isSelected = selectedSlotIndex === slot.slotIndex
  if (!isSelected && hoveredSlotIndex !== slot.slotIndex) {
    return
  }
  const x = slot.x * camera.scale + camera.offsetX
  const y = slot.y * camera.scale + camera.offsetY
  const halfWidth = (slot.width / 2) * camera.scale
  const halfHeight = (slot.height / 2) * camera.scale
  context.save()
  context.strokeStyle = `rgba(129, 231, 237, ${isSelected ? 0.9 : 0.6})`
  context.lineWidth = isSelected ? 2 : 1.4
  if (isSelected) {
    context.setLineDash([10, 7])
    context.lineDashOffset = -timeMs / 40
  }
  context.shadowColor = 'rgba(91, 224, 230, 0.8)'
  context.shadowBlur = 8
  context.lineJoin = 'round'
  context.beginPath()
  // Only the two front edges: a building on the pad hides the back ones.
  context.moveTo(x - halfWidth, y)
  context.lineTo(x, y + halfHeight)
  context.lineTo(x + halfWidth, y)
  context.stroke()
  context.restore()
}

const TRAIL_STEPS = 9

/** How close to its berth a ship stirs up dust, in grid units. */
const DUST_DISTANCE = 1.4

/** The engines blow dust over the pad while the ship comes down or takes off. */
function drawLandingDust(
  context: CanvasRenderingContext2D,
  { state, distance, berth, opacity }: BerthVisit,
  camera: StationCameraState,
) {
  const closeness = 1 - Math.abs(distance) / DUST_DISTANCE
  if (state === 'docked' || closeness <= 0) {
    return
  }
  const { x, y, z } = BERTHS[berth]
  const ground = stationPoint(x, y, z)
  const unit = STATION_UNIT_PX * camera.scale
  // Strongest half way down, and gone at the touch.
  const power = Math.sin(closeness * Math.PI) * opacity
  context.save()
  context.fillStyle = '#b9c4d6'
  context.globalAlpha = 0.3 * power
  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2
    const reach = unit * (0.7 + 0.9 * closeness)
    const size = unit * (0.22 + 0.1 * (index % 3))
    context.beginPath()
    context.ellipse(
      ground.x * camera.scale + camera.offsetX + Math.cos(angle) * reach,
      ground.y * camera.scale + camera.offsetY + Math.sin(angle) * reach * ISO_RATIO,
      size,
      size * 0.6,
      0,
      0,
      Math.PI * 2,
    )
    context.fill()
  }
  context.restore()
}

function drawShip(
  context: CanvasRenderingContext2D,
  visit: BerthVisit,
  camera: StationCameraState,
  images: Map<string, HTMLImageElement>,
  call: WaitingCall | null,
) {
  const sprite = shipSprites[visit.ship]
  const image = loadImage(sprite.path, images)
  if (!image.complete || image.naturalWidth <= 0 || visit.opacity <= 0) {
    return
  }
  const berth = BERTHS[visit.berth]
  // The freighter climbs to the right; the others come down past the station's side, so at the
  // right berth they are drawn mirrored.
  const isFreighter = visit.ship === 'freighter'
  const isMirrored = visit.berth === 'right' && !isFreighter
  const directionX = isMirrored ? -1 : 1
  const directionY = isFreighter ? -1 : 1
  const ground = stationPoint(
    berth.x + visit.distance * directionX,
    berth.y + visit.distance * directionY,
    berth.z + Math.min(MAX_LIFT, Math.abs(visit.distance) * 0.4),
  )
  const rect = spriteRect(sprite, ground, image, camera)
  const centerX = ground.x * camera.scale + camera.offsetX

  drawLandingDust(context, visit, camera)
  context.save()
  context.globalAlpha = visit.opacity
  if (isMirrored) {
    context.translate(centerX * 2, 0)
    context.scale(-1, 1)
  }
  if (visit.thrust > 0) {
    // The engines are at the back end of the image.
    const engine = {
      x: rect.x + rect.width * (isFreighter ? 0.08 : 0.05),
      y: rect.y + rect.height * (isFreighter ? 0.82 : 0.2),
    }
    const size = STATION_UNIT_PX * camera.scale
    // The line it flies along, seen from the engines.
    const back = { x: -size, y: -directionY * size * ISO_RATIO }
    for (let step = 1; step <= TRAIL_STEPS; step += 1) {
      const far = step * 0.42 * (0.4 + visit.thrust)
      const point = { x: engine.x + back.x * far, y: engine.y + back.y * far }
      const fade = 1 - step / (TRAIL_STEPS + 1)
      drawGlow(context, point, size * 0.5 * fade, '#5bd6ff', visit.thrust * 0.5 * fade)
    }
    drawGlow(context, engine, size * (0.6 + visit.thrust), '#5bd6ff', 0.25 + visit.thrust * 0.7)
    drawGlow(context, engine, size * (0.25 + visit.thrust * 0.3), '#ffffff', visit.thrust * 0.8)
  }
  if (call && call.power > 0) {
    context.shadowColor = call.color
    context.shadowBlur = Math.max(8, rect.width * 0.2) * call.power
  }
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
  context.restore()
  if (call) {
    const middle = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    drawGlow(context, middle, rect.width * 0.7, call.color, call.glow * call.power * visit.opacity)
  }
}

function drawLamp(
  context: CanvasRenderingContext2D,
  point: { x: number; y: number },
  unit: number,
  color: string,
  power: number,
) {
  context.save()
  context.globalAlpha *= 0.4 + 0.6 * power
  context.fillStyle = power > 0.5 ? '#ffffff' : color
  context.beginPath()
  context.arc(point.x, point.y, Math.max(1.2, unit * 0.09), 0, Math.PI * 2)
  context.fill()
  context.restore()
  drawGlow(context, point, unit * 0.6, color, power * 0.75)
}

function drawGlow(
  context: CanvasRenderingContext2D,
  point: { x: number; y: number },
  radius: number,
  color: string,
  alpha: number,
) {
  if (alpha <= 0) {
    return
  }
  context.save()
  context.globalCompositeOperation = 'lighter'
  context.globalAlpha *= Math.min(1, alpha)
  const gradient = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, `${color}00`)
  context.fillStyle = gradient
  context.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2)
  context.restore()
}
