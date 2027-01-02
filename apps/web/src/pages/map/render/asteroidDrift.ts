import { t } from '@lingui/core/macro'
import { driftAt, driftOnLine, isInScanArea } from '@beltwork/domain'
import type { MapAsteroid, MapCoordinates, MapSnapshot, MapWorldBounds } from '../../../types/app'
import { asteroidIconSize } from './asteroidSize'
import type { CameraState } from './mapCanvas'

/** An asteroid moves less than a pixel between two ticks at the usual zoom. */
export const DRIFT_TICK_MS = 5_000

/** The asteroids at an instant, computed from the snapshot with no request. */
export function driftAsteroids(
  { asteroids, scanArea, worldBounds }: Pick<MapSnapshot, 'asteroids' | 'scanArea' | 'worldBounds'>,
  nowMs: number,
): MapAsteroid[] {
  return asteroids.map(({ positionedAtMs, ...asteroid }) => {
    const position = driftAt(asteroid, asteroid.drift, nowMs - positionedAtMs, worldBounds)
    return {
      ...asteroid,
      x: position.x,
      y: position.y,
      inScanRange:
        scanArea !== null &&
        isInScanArea({ center: scanArea, rangeUnits: scanArea.rangeUnits }, position),
    }
  })
}

/**
 * Where a rig that left at `launchedAtMs` finds its asteroid. When the asteroid has crossed the edge
 * of the map since, this is its place just beyond the edge, so the rig does not jump to the other
 * side.
 */
export function rigTarget(
  asteroid: Pick<MapAsteroid, 'x' | 'y' | 'drift'>,
  launchedAtMs: number,
  nowMs: number,
  worldBounds: MapWorldBounds,
): MapCoordinates {
  const flownMs = Math.max(0, nowMs - launchedAtMs)
  const atLaunch = driftAt(asteroid, asteroid.drift, -flownMs, worldBounds)
  return driftOnLine(atLaunch, asteroid.drift, flownMs)
}

const ARROW_COLOR = '#34d399'
/** From the edge of the icon, clear of the selection ring and its ticks. */
const ARROW_GAP_PX = 20
const ARROW_MIN_LENGTH_PX = 18
const ARROW_PX_PER_UNIT_PER_HOUR = 0.9
const ARROW_MAX_LENGTH_PX = 90
const ARROW_HEAD_PX = 9

/** Points where an asteroid or a station heads, longer the faster it drifts, with its speed at the tip. */
export function drawDriftArrow(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  { x, y, drift }: Pick<MapAsteroid, 'x' | 'y' | 'drift'>,
  iconSize = asteroidIconSize(camera.scale),
): void {
  const speed = Math.hypot(drift.x, drift.y)
  if (speed === 0) {
    return
  }
  const direction = { x: drift.x / speed, y: drift.y / speed }
  const length = Math.min(
    ARROW_MAX_LENGTH_PX,
    ARROW_MIN_LENGTH_PX + speed * ARROW_PX_PER_UNIT_PER_HOUR,
  )
  const centre = {
    x: x * camera.scale + camera.offsetX,
    y: y * camera.scale + camera.offsetY,
  }
  const arrowStart = iconSize / 2 + ARROW_GAP_PX
  const along = (distance: number, side = 0) => ({
    x: centre.x + direction.x * distance - direction.y * side,
    y: centre.y + direction.y * distance + direction.x * side,
  })
  const start = along(arrowStart)
  const neck = along(arrowStart + length - ARROW_HEAD_PX)
  const tip = along(arrowStart + length)
  const left = along(arrowStart + length - ARROW_HEAD_PX, ARROW_HEAD_PX * 0.6)
  const right = along(arrowStart + length - ARROW_HEAD_PX, -ARROW_HEAD_PX * 0.6)

  context.save()
  context.strokeStyle = ARROW_COLOR
  context.fillStyle = ARROW_COLOR
  context.lineWidth = 2.5
  context.lineCap = 'round'
  context.beginPath()
  context.moveTo(start.x, start.y)
  context.lineTo(neck.x, neck.y)
  context.stroke()
  context.beginPath()
  context.moveTo(tip.x, tip.y)
  context.lineTo(left.x, left.y)
  context.lineTo(right.x, right.y)
  context.closePath()
  context.fill()
  const label = along(arrowStart + length + 8)
  context.font = '600 12px system-ui, sans-serif'
  context.textAlign = direction.x > 0.4 ? 'left' : direction.x < -0.4 ? 'right' : 'center'
  context.textBaseline = direction.y > 0.4 ? 'top' : direction.y < -0.4 ? 'bottom' : 'middle'
  context.fillText(t`${String(Math.round(speed))} units/h`, label.x, label.y)
  context.restore()
}
