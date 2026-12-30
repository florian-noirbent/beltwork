import { asteroidIconSize } from './asteroidSize'
import type { CameraState } from './mapCanvas'

type Point = { x: number; y: number }

const BEAM = '#5be0e6'
const HOT = '#ffd9a0'

/** From the edge of the asteroid to the rig beside it. */
const RIG_DISTANCE_PX = 15

const CHIPS = 3
const CHIP_FLIGHT_MS = 1_700
const SPARKS = 5
const SPARK_MS = 520

/**
 * One of the player's rigs at work: it stands beside its asteroid on the side of the station, its
 * beam cuts, sparks fly and chips drift to it. With reduced motion (`timeMs` 0) only the rig and a
 * steady beam show.
 */
export function drawMiningWork(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  { station, asteroid }: { station: Point; asteroid: Point },
  timeMs: number,
): void {
  const at = {
    x: asteroid.x * camera.scale + camera.offsetX,
    y: asteroid.y * camera.scale + camera.offsetY,
  }
  const length = Math.hypot(station.x - asteroid.x, station.y - asteroid.y)
  const direction =
    length === 0
      ? { x: 0, y: -1 }
      : { x: (station.x - asteroid.x) / length, y: (station.y - asteroid.y) / length }
  const edge = asteroidIconSize(camera.scale) / 2
  const along = (distance: number, side = 0): Point => ({
    x: at.x + direction.x * distance - direction.y * side,
    y: at.y + direction.y * distance + direction.x * side,
  })
  const cut = along(edge * 0.55)
  const rig = along(edge + RIG_DISTANCE_PX)

  context.save()
  context.globalCompositeOperation = 'lighter'
  context.lineCap = 'round'
  context.strokeStyle = BEAM
  // Slow, so that the beam breathes and never flashes.
  const power = 0.75 + 0.25 * Math.cos(timeMs / 700)
  for (const [width, alpha] of [
    [5, 0.22],
    [1.5, 0.9],
  ] as const) {
    context.globalAlpha = alpha * power
    context.lineWidth = width
    context.beginPath()
    context.moveTo(rig.x, rig.y)
    context.lineTo(cut.x, cut.y)
    context.stroke()
  }
  if (timeMs > 0) {
    drawSparks(context, cut, direction, timeMs)
  }
  context.restore()

  context.save()
  if (timeMs > 0) {
    context.fillStyle = HOT
    for (let index = 0; index < CHIPS; index += 1) {
      const share = (timeMs / CHIP_FLIGHT_MS + index / CHIPS) % 1
      const side = Math.sin(share * Math.PI) * (index % 2 === 0 ? 6 : -6)
      const chip = along(edge * 0.55 + (edge * 0.45 + RIG_DISTANCE_PX) * share, side)
      context.globalAlpha = Math.sin(share * Math.PI)
      context.fillRect(chip.x - 1.2, chip.y - 1.2, 2.4, 2.4)
    }
  }
  context.globalAlpha = 1
  context.fillStyle = '#eafcff'
  context.shadowColor = BEAM
  context.shadowBlur = 8
  context.beginPath()
  context.arc(rig.x, rig.y, 3, 0, Math.PI * 2)
  context.fill()
  context.restore()
}

/** They leave the cut toward the rig, each along a line of its own. */
function drawSparks(
  context: CanvasRenderingContext2D,
  cut: Point,
  direction: Point,
  timeMs: number,
) {
  context.strokeStyle = HOT
  context.lineWidth = 1.2
  const towardRig = Math.atan2(direction.y, direction.x)
  for (let index = 0; index < SPARKS; index += 1) {
    const turn = timeMs / SPARK_MS + index / SPARKS
    const share = turn % 1
    // Another angle on every turn, and the same one during it.
    const spread = Math.sin((Math.floor(turn) + 1) * 12.9898 + index * 78.233)
    const angle = towardRig + spread * 1.25
    const far = 3 + 11 * share
    context.globalAlpha = 0.9 * (1 - share)
    context.beginPath()
    context.moveTo(cut.x + Math.cos(angle) * far, cut.y + Math.sin(angle) * far)
    context.lineTo(cut.x + Math.cos(angle) * (far + 3), cut.y + Math.sin(angle) * (far + 3))
    context.stroke()
  }
}
