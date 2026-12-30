import type { MapCoordinates } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/** What happens once on the map, drawn over the entities for a second or two. */
export type MapMoment = {
  /** In map units. */
  at: MapCoordinates
  /** Of `performance.now()`. */
  startedAtMs: number
} & (
  | { kind: 'launch'; to: MapCoordinates; color: string }
  | { kind: 'arrival'; color: string }
  /** `at` is the scanner. */
  | { kind: 'scan'; target: MapCoordinates; radius: number }
  | { kind: 'select'; radius: number; color: string }
  | { kind: 'emptied'; image: HTMLImageElement; size: number }
)

const DURATION_MS: Record<MapMoment['kind'], number> = {
  launch: 1_100,
  arrival: 1_000,
  scan: 1_500,
  select: 320,
  emptied: 1_500,
}

const SIGNAL = '#5be0e6'

/** Share of a scan after which its ring reaches the asteroid. */
const SCAN_REACH = 0.5

export function isMapMomentOver({ kind, startedAtMs }: MapMoment, nowMs: number): boolean {
  return nowMs - startedAtMs >= DURATION_MS[kind]
}

const easeOut = (share: number) => 1 - (1 - share) ** 3

type Point = { x: number; y: number }

export function drawMapMoment(
  context: CanvasRenderingContext2D,
  moment: MapMoment,
  camera: CameraState,
  nowMs: number,
  /** With reduced motion a mark lights up and fades in one place. */
  isStill: boolean,
): void {
  const progress = (nowMs - moment.startedAtMs) / DURATION_MS[moment.kind]
  if (progress < 0 || progress >= 1) {
    return
  }
  const toScreen = ({ x, y }: MapCoordinates): Point => ({
    x: x * camera.scale + camera.offsetX,
    y: y * camera.scale + camera.offsetY,
  })
  const at = toScreen(moment.at)
  context.save()
  if (moment.kind === 'emptied') {
    drawEmptied(context, at, moment, progress, isStill)
  } else if (isStill) {
    drawStill(context, moment.kind === 'scan' ? toScreen(moment.target) : at, moment, progress)
  } else if (moment.kind === 'launch') {
    drawLaunch(context, at, toScreen(moment.to), moment.color, progress)
  } else if (moment.kind === 'arrival') {
    drawRing(context, at, 10 + 34 * easeOut(progress), moment.color, 1 - progress)
    const second = Math.max(0, progress * 1.4 - 0.4)
    drawRing(context, at, 6 + 24 * easeOut(second), moment.color, second > 0 ? 1 - second : 0)
  } else if (moment.kind === 'scan') {
    drawScan(context, at, toScreen(moment.target), moment.radius, progress)
  } else {
    drawRing(
      context,
      at,
      moment.radius * (1 + 1.3 * (1 - easeOut(progress))),
      moment.color,
      0.2 + 0.6 * progress,
    )
  }
  context.restore()
}

function drawStill(
  context: CanvasRenderingContext2D,
  at: Point,
  moment: Exclude<MapMoment, { kind: 'emptied' }>,
  progress: number,
) {
  if (moment.kind === 'scan') {
    drawRing(context, at, moment.radius, SIGNAL, 1 - progress)
  } else if (moment.kind !== 'select') {
    drawRing(context, at, 26, moment.color, 1 - progress)
  }
}

function drawRing(
  context: CanvasRenderingContext2D,
  at: Point,
  radius: number,
  color: string,
  alpha: number,
) {
  if (alpha <= 0) {
    return
  }
  context.globalAlpha = alpha
  context.strokeStyle = color
  context.lineWidth = 2
  context.beginPath()
  context.arc(at.x, at.y, radius, 0, Math.PI * 2)
  context.stroke()
}

const BURST_SPARKS = 12

/** A burst at the station, and a light that draws the route ahead of the ship. */
function drawLaunch(
  context: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  color: string,
  progress: number,
) {
  context.globalCompositeOperation = 'lighter'
  context.strokeStyle = color
  context.lineCap = 'round'
  const burst = Math.min(1, progress * 2)
  context.globalAlpha = 1 - burst
  context.lineWidth = 2
  context.beginPath()
  for (let index = 0; index < BURST_SPARKS; index += 1) {
    const angle = (index / BURST_SPARKS) * Math.PI * 2
    const reach = 16 + (18 + 8 * (index % 3)) * easeOut(burst)
    const length = 8 * (1 - burst)
    context.moveTo(from.x + Math.cos(angle) * reach, from.y + Math.sin(angle) * reach)
    context.lineTo(
      from.x + Math.cos(angle) * (reach + length),
      from.y + Math.sin(angle) * (reach + length),
    )
  }
  context.stroke()

  const drawn = easeOut(Math.min(1, progress * 1.5))
  const head = { x: from.x + (to.x - from.x) * drawn, y: from.y + (to.y - from.y) * drawn }
  context.globalAlpha = Math.min(1, (1 - progress) * 2) * 0.8
  context.lineWidth = 3
  context.beginPath()
  context.moveTo(from.x, from.y)
  context.lineTo(head.x, head.y)
  context.stroke()
}

/** The ring of the scanner grows until it meets the asteroid, which lights up. */
function drawScan(
  context: CanvasRenderingContext2D,
  from: Point,
  target: Point,
  radius: number,
  progress: number,
) {
  const distance = Math.hypot(target.x - from.x, target.y - from.y)
  if (progress < SCAN_REACH) {
    const share = progress / SCAN_REACH
    drawRing(context, from, distance * share, SIGNAL, 0.75 * (1 - 0.5 * share))
    drawRing(context, from, Math.max(0, distance * share - 7), SIGNAL, 0.25 * (1 - 0.5 * share))
    return
  }
  const after = (progress - SCAN_REACH) / (1 - SCAN_REACH)
  context.globalAlpha = 0.5 * (1 - after)
  context.fillStyle = SIGNAL
  context.beginPath()
  context.arc(target.x, target.y, radius, 0, Math.PI * 2)
  context.fill()
  drawRing(context, target, radius * (1 + 0.9 * easeOut(after)), SIGNAL, 1 - after)
}

const SHARDS: ReadonlyArray<{ x: number; y: number; turn: number }> = [
  { x: 0, y: 0, turn: -0.5 },
  { x: 1, y: 0, turn: 0.6 },
  { x: 0, y: 1, turn: 0.4 },
  { x: 1, y: 1, turn: -0.7 },
]

/** The asteroid shakes, breaks in four and fades. */
function drawEmptied(
  context: CanvasRenderingContext2D,
  at: Point,
  { image, size }: Extract<MapMoment, { kind: 'emptied' }>,
  progress: number,
  isStill: boolean,
) {
  if (!image.complete || image.naturalWidth <= 0) {
    return
  }
  const breaking = isStill ? 0 : Math.max(0, (progress - 0.25) / 0.75)
  context.globalAlpha = isStill ? 1 - progress : 1 - breaking
  if (breaking === 0) {
    const shake = isStill ? 0 : Math.sin(progress * 90) * 1.5
    context.drawImage(image, at.x - size / 2 + shake, at.y - size / 2, size, size)
    return
  }
  const half = size / 2
  const apart = size * 0.55 * easeOut(breaking)
  const sourceWidth = image.naturalWidth / 2
  const sourceHeight = image.naturalHeight / 2
  for (const shard of SHARDS) {
    const directionX = shard.x === 0 ? -1 : 1
    const directionY = shard.y === 0 ? -1 : 1
    context.save()
    context.translate(
      at.x + directionX * (half / 2 + apart),
      at.y + directionY * (half / 2 + apart * 0.8),
    )
    context.rotate(shard.turn * breaking)
    context.drawImage(
      image,
      shard.x * sourceWidth,
      shard.y * sourceHeight,
      sourceWidth,
      sourceHeight,
      -half / 2,
      -half / 2,
      half,
      half,
    )
    context.restore()
  }
}
