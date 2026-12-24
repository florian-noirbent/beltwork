import type { MapAsteroid, MapScanArea } from '../../../types/app'
import type { CameraState } from './mapCanvas'

const SCAN_AREA_FILL = 'rgba(91, 224, 230, 0.045)'
const SCAN_AREA_STROKE = 'rgba(91, 224, 230, 0.45)'
const IN_RANGE_RING_STROKE = 'rgba(91, 224, 230, 0.6)'
/** Just outside the 36 pixel asteroid icon. */
export const IN_RANGE_RING_RADIUS_PX = 22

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
  context.lineWidth = 1.5
  context.stroke()
  context.restore()
}

/** The server decides which asteroids are in range (`inScanRange`), with the edge included. */
export function drawScanRangeMarkers(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  asteroids: readonly MapAsteroid[],
): void {
  context.save()
  context.setLineDash([])
  context.strokeStyle = IN_RANGE_RING_STROKE
  context.lineWidth = 1.5
  for (const asteroid of asteroids) {
    if (!asteroid.inScanRange) {
      continue
    }
    context.beginPath()
    context.arc(
      asteroid.x * camera.scale + camera.offsetX,
      asteroid.y * camera.scale + camera.offsetY,
      IN_RANGE_RING_RADIUS_PX,
      0,
      Math.PI * 2,
    )
    context.stroke()
  }
  context.restore()
}
