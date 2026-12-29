/**
 * The geometry of the station scene: one isometric grid (a true 30 degree one, like the building
 * art). `x` runs to the right and `y` down the deck, in units of a sixth of a pad; `z` rises.
 *
 * The end-to-end tests (`e2e/`) also use it, to click a slot where the page draws it. The module
 * imports nothing, so both can load it.
 */

export type StationImageSize = {
  width: number
  height: number
}

/** Also the coordinate space of the scene. */
export const stationImageSize: StationImageSize = {
  width: 1536,
  height: 1024,
}

/** Scene pixels per grid unit. */
export const STATION_UNIT_PX = stationImageSize.width / 33

/** How much shorter a length down the deck is drawn than the same length across it (tan 30°). */
export const ISO_RATIO = Math.tan(Math.PI / 6)

const ORIGIN_X = stationImageSize.width / 2
const ORIGIN_Y = stationImageSize.height / 2 + 0.45 * STATION_UNIT_PX

/** In scene pixels. */
export function stationPoint(x: number, y: number, z = 0): { x: number; y: number } {
  return {
    x: ORIGIN_X + x * STATION_UNIT_PX,
    y: ORIGIN_Y + (y * ISO_RATIO - z) * STATION_UNIT_PX,
  }
}

/** In grid units: the outer ring lies below the deck. */
export const RING_HEIGHT = -0.6

/** The outline of the raised floor painted on the platform, in scene pixels. */
export const deckFloorOutline: ReadonlyArray<{ x: number; y: number }> = [
  stationPoint(-7.1, -7.9),
  stationPoint(7.1, -7.9),
  stationPoint(14.25, -0.75),
  stationPoint(14.25, 0.75),
  stationPoint(7.1, 7.9),
  stationPoint(-7.1, 7.9),
  stationPoint(-14.25, 0.75),
  stationPoint(-14.25, -0.75),
]

/** From its left corner to its right one, in grid units. */
const PAD_UNITS = 6

export type StationSlotLayout = {
  slotIndex: number
  /** Centre of the pad, in scene pixels. */
  x: number
  y: number
  /** The box around the pad's diamond, in scene pixels. */
  width: number
  height: number
}

/** In slot order. They match the pads painted on the platform. */
const SLOT_GRID_POSITIONS: ReadonlyArray<readonly [x: number, y: number]> = [
  [-7, -4.5],
  [0, -4.5],
  [7, -4.5],
  [-10.5, 0],
  [-3.5, 0],
  [3.5, 0],
  [10.5, 0],
  [-7, 4.5],
  [0, 4.5],
  [7, 4.5],
]

/** From the back of the deck to its front. */
export const stationSlotLayout: StationSlotLayout[] = SLOT_GRID_POSITIONS.map(([x, y], index) => ({
  slotIndex: index + 1,
  ...stationPoint(x, y),
  width: PAD_UNITS * STATION_UNIT_PX,
  height: PAD_UNITS * ISO_RATIO * STATION_UNIT_PX,
}))

/** The scale at which the scene just covers the canvas. */
export function getCoverScale(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): number {
  return Math.max(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height)
}

/** The scale at which the whole scene just fits in the canvas. */
export function getFitScale(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): number {
  return Math.min(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height)
}

/** Centred, with the whole station in view. */
export function getFittingView(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): { scale: number; offset: { x: number; y: number } } {
  const scale = getFitScale(canvasSize, imageSize)
  return {
    scale,
    offset: {
      x: (canvasSize.width - imageSize.width * scale) / 2,
      y: (canvasSize.height - imageSize.height * scale) / 2,
    },
  }
}
