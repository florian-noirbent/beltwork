/**
 * The camera of the map canvas, as pure functions. The end-to-end tests (`e2e/`) also use them, to
 * click an element where the page draws it. The module imports nothing, so both can load it.
 */

export type WorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export type MapPoint = { x: number; y: number }

/** Canvas pixels per world unit, and where the world origin is drawn. */
export type MapView = { scale: number; offset: MapPoint }

/** Pixels the camera may show beyond each edge of the world. */
const MAP_EDGE_MARGIN_PX = 32

export const MAP_MIN_SCALE = 0.1
export const MAP_MAX_SCALE = 4

export const MAP_INITIAL_SCALE = 1

/** One wheel step. */
const MAP_WHEEL_ZOOM_OUT_FACTOR = 0.9
const MAP_WHEEL_ZOOM_IN_FACTOR = 1.1

/** A world narrower (or shorter) than the canvas is centred on that axis. */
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
 * The player's station in the middle, zoomed so the whole scan area fits, at most at
 * `MAP_INITIAL_SCALE`. The result is not clamped.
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

/** Between a revealed element and the edges of the free part of the canvas. */
const REVEAL_MARGIN_PX = 90

/**
 * The offset that brings `point` into the `free` part of the canvas, in canvas pixels, with the
 * shortest way. It is the current offset when the point is in it, or when nothing much is free, such
 * as under the panel on a phone. The result is not clamped.
 */
export function revealOffset(
  { scale, offset }: MapView,
  point: MapPoint,
  free: { width: number; height: number },
): MapPoint {
  if (Math.min(free.width, free.height) < REVEAL_MARGIN_PX * 2) {
    return offset
  }
  const shift = (place: number, length: number) =>
    Math.min(length - REVEAL_MARGIN_PX, Math.max(REVEAL_MARGIN_PX, place)) - place
  return {
    x: offset.x + shift(point.x * scale + offset.x, free.width),
    y: offset.y + shift(point.y * scale + offset.y, free.height),
  }
}

/** The world point under the pointer stays under it. The result is not clamped. */
export function zoomMapViewAt(view: MapView, pointer: MapPoint, deltaY: number): MapView {
  const factor = deltaY > 0 ? MAP_WHEEL_ZOOM_OUT_FACTOR : MAP_WHEEL_ZOOM_IN_FACTOR
  const scale = Math.min(MAP_MAX_SCALE, Math.max(MAP_MIN_SCALE, view.scale * factor))
  const worldX = (pointer.x - view.offset.x) / view.scale
  const worldY = (pointer.y - view.offset.y) / view.scale
  return { scale, offset: { x: pointer.x - worldX * scale, y: pointer.y - worldY * scale } }
}
