import type { MapAsteroid, MapScanArea } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/** Fill of the scan disk: faint, so the asteroids on it stay readable. */
const SCAN_AREA_FILL = 'rgba(91, 224, 230, 0.045)'
/** Edge of the scan disk. */
const SCAN_AREA_STROKE = 'rgba(91, 224, 230, 0.45)'
/** Ring around an asteroid within the scan area. */
const IN_RANGE_RING_STROKE = 'rgba(91, 224, 230, 0.6)'
/** Radius of that ring on screen, in pixels: just outside the 36 pixel asteroid icon. */
export const IN_RANGE_RING_RADIUS_PX = 22

/**
 * Draws the player's scan area (decision D18): the disk of `scanArea.rangeUnits` around the
 * station, filled faintly and edged with a dashed line. The map draws it under the entities.
 *
 * @param context The canvas context.
 * @param camera The view: scale and offset from map units to screen pixels.
 * @param scanArea `scan_area` of `GET /v1/map`, or `null` without a station or a built scanner,
 *   in which case nothing is drawn.
 */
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

/**
 * Rings every asteroid within the scan area (`inScanRange` of the map, which the server decides
 * with the edge included), so the player tells at a glance which asteroids a scan can reach. The
 * map draws the rings under the entities.
 *
 * @param context The canvas context.
 * @param camera The view.
 * @param asteroids The asteroids of the map.
 */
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
