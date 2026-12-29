import type { MapAsteroid, MapScanArea } from '../../../types/app'
import { asteroidIconSize } from './asteroidSize'
import type { CameraState } from './mapCanvas'

const SCAN_AREA_FILL = 'rgba(91, 224, 230, 0.02)'
const SCAN_AREA_STROKE = 'rgba(91, 224, 230, 0.24)'
const IN_RANGE_RING_STROKE = 'rgba(91, 224, 230, 0.32)'
/** Between an asteroid's icon and the ring that marks it as in range. */
const IN_RANGE_RING_GAP_PX = 4

export function inRangeRingRadius(scale: number): number {
  return asteroidIconSize(scale) / 2 + IN_RANGE_RING_GAP_PX
}

export function drawScanArea(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  scanArea: MapScanArea | null,
): void {
  if (scanArea === null) {
    return
  }

  const x = scanArea.x * camera.scale + camera.offsetX
  const y = scanArea.y * camera.scale + camera.offsetY
  const radius = scanArea.rangeUnits * camera.scale

  context.save()
  context.fillStyle = SCAN_AREA_FILL
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fill()
  context.setLineDash([8, 6])
  context.strokeStyle = SCAN_AREA_STROKE
  context.lineWidth = 1
  context.stroke()
  context.restore()
}

/** `driftAsteroids` tells which asteroids are in range, with the edge included. */
export function drawScanRangeMarkers(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  asteroids: readonly MapAsteroid[],
): void {
  context.save()
  context.setLineDash([])
  context.strokeStyle = IN_RANGE_RING_STROKE
  context.lineWidth = 1
  const ringRadius = inRangeRingRadius(camera.scale)
  for (const asteroid of asteroids) {
    if (!asteroid.inScanRange) {
      continue
    }
    context.beginPath()
    context.arc(
      asteroid.x * camera.scale + camera.offsetX,
      asteroid.y * camera.scale + camera.offsetY,
      ringRadius,
      0,
      Math.PI * 2,
    )
    context.stroke()
  }
  context.restore()
}
