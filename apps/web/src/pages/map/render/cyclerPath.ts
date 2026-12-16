import type { MapCoordinates, PlacedMapCycler } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/**
 * The path of the week's Aldrin Cycler on the map (ADR-0011, section 2): a straight line from its
 * entry point on one side of the map to its exit point on the opposite side. The part already
 * flown, from the entry point to the cycler, is drawn faint and dashed; the part ahead, from the
 * cycler to the exit point, is drawn solid, so a player sees where the cycler is going.
 */

/**
 * Milliseconds between two moves of the cycler on the map. A display setting, not a game rule: the
 * cycler crosses the map in a week, about one map unit a minute on today's map, so it moves far
 * less than a pixel between two moves at any zoom.
 */
export const CYCLER_TICK_MS = 5_000

/**
 * Milliseconds before the map is loaded again when the load at the end of the cycler's week did not
 * bring the next week's cycler: the browser's clock is ahead of the API's, or the load failed. A
 * transport setting of the client, not a game rule.
 */
export const CYCLER_RELOAD_RETRY_MS = 10_000

/** The colour of the cycler: amber, apart from the stations, hubs, rigs and freighters. */
export const CYCLER_COLOR = '#f59e0b'

/** The style of the part of the path already flown. */
const FLOWN_STYLE = { strokeStyle: 'rgba(245, 158, 11, 0.28)', lineWidth: 1.5, dash: [4, 6] }

/** The style of the part of the path ahead. */
const AHEAD_STYLE = { strokeStyle: 'rgba(245, 158, 11, 0.7)', lineWidth: 2, dash: [] }

type LineStyle = { strokeStyle: string; lineWidth: number; dash: number[] }

/**
 * Draws the path of the cycler, split at its position.
 *
 * @param context The 2D context of the map canvas.
 * @param camera The camera of the map.
 * @param cycler The cycler placed at the instant drawn (`placeCycler`).
 */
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
