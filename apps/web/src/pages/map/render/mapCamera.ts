/**
 * The camera of the map canvas, as pure functions: where the map page starts, how a wheel step
 * zooms and how the view is kept inside the world. The map page (`MapPage`) uses them, and so do
 * the end-to-end tests (`e2e/`), which must click an element of the canvas where the page draws it.
 * The module imports nothing, so both can load it.
 */

/** The world rectangle of the map, in world units. */
export type WorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** A point, in world units or in canvas pixels. */
export type MapPoint = { x: number; y: number }

/** What the map camera shows: canvas pixels per world unit, and where the world origin is drawn. */
export type MapView = { scale: number; offset: MapPoint }

/** Pixels the camera may show beyond each edge of the world. */
const MAP_EDGE_MARGIN_PX = 32

/** Smallest and largest scale the wheel reaches. */
export const MAP_MIN_SCALE = 0.1
export const MAP_MAX_SCALE = 4

/** Scale of the first view, centred on the player's station (`initialMapView`). */
export const MAP_INITIAL_SCALE = 1

/** Factor of one wheel step away from the reader (zoom out) and towards them (zoom in). */
export const MAP_WHEEL_ZOOM_OUT_FACTOR = 0.9
export const MAP_WHEEL_ZOOM_IN_FACTOR = 1.1

/**
 * Keeps the camera offset inside the world plus a small margin. A world narrower (or shorter) than
 * the canvas is centred on that axis instead.
 *
 * @returns The clamped offset.
 */
export function clampMapCameraOffset(
  offsetX: number,
  offsetY: number,
  scale: number,
  viewportWidth: number,
  viewportHeight: number,
  worldBounds: WorldBounds,
) {
  const worldLeft = worldBounds.minX * scale
  const worldRight = worldBounds.maxX * scale
  const worldTop = worldBounds.minY * scale
  const worldBottom = worldBounds.maxY * scale

  const worldWidth = worldRight - worldLeft
  const worldHeight = worldBottom - worldTop
  const paddedWorldWidth = worldWidth + MAP_EDGE_MARGIN_PX * 2
  const paddedWorldHeight = worldHeight + MAP_EDGE_MARGIN_PX * 2

  const centeredOffsetX = (viewportWidth - (worldLeft + worldRight)) / 2
  const centeredOffsetY = (viewportHeight - (worldTop + worldBottom)) / 2

  const minOffsetX = viewportWidth - MAP_EDGE_MARGIN_PX - worldRight
  const maxOffsetX = MAP_EDGE_MARGIN_PX - worldLeft
  const minOffsetY = viewportHeight - MAP_EDGE_MARGIN_PX - worldBottom
  const maxOffsetY = MAP_EDGE_MARGIN_PX - worldTop

  return {
    x:
      paddedWorldWidth <= viewportWidth
        ? centeredOffsetX
        : Math.min(maxOffsetX, Math.max(minOffsetX, offsetX)),
    y:
      paddedWorldHeight <= viewportHeight
        ? centeredOffsetY
        : Math.min(maxOffsetY, Math.max(minOffsetY, offsetY)),
  }
}

/** Share of the canvas's shorter side that the scan area spans in the first view. */
const INITIAL_FRAME_SHARE = 0.86

/**
 * The first view of the map, before clamping: the player's station in the middle of the canvas,
 * zoomed so the whole scan area fits (the asteroids the player can reach first), at most at
 * `MAP_INITIAL_SCALE`. Without a scan area, at `MAP_INITIAL_SCALE`.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param anchor Position of the player's station, in world units.
 * @param frameRadius Radius of the scan area in world units, or `null` without one.
 * @returns The view.
 */
export function initialMapView(
  canvasSize: { width: number; height: number },
  anchor: MapPoint,
  frameRadius: number | null = null,
): MapView {
  const fitScale =
    frameRadius !== null && frameRadius > 0
      ? (Math.min(canvasSize.width, canvasSize.height) * INITIAL_FRAME_SHARE) / (frameRadius * 2)
      : MAP_INITIAL_SCALE
  const scale = Math.max(MAP_MIN_SCALE, Math.min(MAP_INITIAL_SCALE, fitScale))
  return {
    scale,
    offset: {
      x: canvasSize.width / 2 - anchor.x * scale,
      y: canvasSize.height / 2 - anchor.y * scale,
    },
  }
}

/**
 * The view after one wheel step at a canvas point: the scale moves by one step, within
 * `MAP_MIN_SCALE` and `MAP_MAX_SCALE`, and the world point under the pointer stays under it. The
 * result is not clamped.
 *
 * @param view Current view.
 * @param pointer Pointer position on the canvas, in pixels.
 * @param deltaY `deltaY` of the wheel event: positive zooms out.
 * @returns The next view.
 */
export function zoomMapViewAt(view: MapView, pointer: MapPoint, deltaY: number): MapView {
  const factor = deltaY > 0 ? MAP_WHEEL_ZOOM_OUT_FACTOR : MAP_WHEEL_ZOOM_IN_FACTOR
  const scale = Math.min(MAP_MAX_SCALE, Math.max(MAP_MIN_SCALE, view.scale * factor))
  const worldX = (pointer.x - view.offset.x) / view.scale
  const worldY = (pointer.y - view.offset.y) / view.scale
  return { scale, offset: { x: pointer.x - worldX * scale, y: pointer.y - worldY * scale } }
}
