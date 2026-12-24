import type { MapCoordinates, PlacedMapCycler } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/**
 * The path of the week's Aldrin Cycler (ADR-0011, section 2): the part already flown is faint and
 * dashed, the part ahead solid.
 */

/** The cycler crosses the map in a week, so it moves far less than a pixel between two moves. */
export const CYCLER_TICK_MS = 5_000

/**
 * Before the map is loaded again when the load at the end of the cycler's week did not bring the
 * next cycler: the browser's clock is ahead of the API's, or the load failed.
 */
export const CYCLER_RELOAD_RETRY_MS = 10_000

export const CYCLER_COLOR = '#f59e0b'

const FLOWN_STYLE = { strokeStyle: 'rgba(245, 158, 11, 0.28)', lineWidth: 1.5, dash: [4, 6] }

const AHEAD_STYLE = { strokeStyle: 'rgba(245, 158, 11, 0.7)', lineWidth: 2, dash: [] }

type LineStyle = { strokeStyle: string; lineWidth: number; dash: number[] }

export function drawCyclerPath(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  cycler: PlacedMapCycler,
) {
  const toScreen = (point: MapCoordinates) => ({
    x: point.x * camera.scale + camera.offsetX,
    y: point.y * camera.scale + camera.offsetY,
  })
  const position = toScreen(cycler)
  drawSegment(context, toScreen(cycler.path.entry), position, FLOWN_STYLE)
  drawSegment(context, position, toScreen(cycler.path.exit), AHEAD_STYLE)
}

function drawSegment(
  context: CanvasRenderingContext2D,
  from: MapCoordinates,
  to: MapCoordinates,
  style: LineStyle,
) {
  context.save()
  context.setLineDash(style.dash)
  context.strokeStyle = style.strokeStyle
  context.lineWidth = style.lineWidth
  context.beginPath()
  context.moveTo(from.x, from.y)
  context.lineTo(to.x, to.y)
  context.stroke()
  context.restore()
}
