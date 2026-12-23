/**
 * The geometry of the station scene: one isometric grid that the platform, the building slots, the
 * decorations and the ships are all placed on, and the first view of the canvas. The station page
 * (`StationHomePage`) uses it, and so do the end-to-end tests (`e2e/`), which click a slot where
 * the page draws it. The module imports nothing, so both can load it.
 *
 * The grid is a true 30 degree isometric one, like the building art. Grid `x` runs to the right and
 * `y` down the deck, in units of a sixth of a pad; `z` rises.
 */

export type StationImageSize = {
  width: number
  height: number
}

/** Size of the platform image, which is also the coordinate space of the scene. */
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

/**
 * @param x Grid units to the right of the middle of the deck.
 * @param y Grid units down the deck from its middle.
 * @param z Grid units above the building deck; the outer ring lies at -0.6.
 * @returns The point in scene pixels.
 */
export function stationPoint(x: number, y: number, z = 0): { x: number; y: number } {
  return {
    x: ORIGIN_X + x * STATION_UNIT_PX,
    y: ORIGIN_Y + (y * ISO_RATIO - z) * STATION_UNIT_PX,
  }
}

/** Width of a pad from its left corner to its right one, in grid units. */
export const PAD_UNITS = 6

export type StationSlotLayout = {
  slotIndex: number
  /** Centre of the pad, in scene pixels. */
  x: number
  y: number
  /** The box around the pad's diamond, in scene pixels. */
  width: number
  height: number
}

/** Centre of each pad on the grid, in slot order. They match the pads painted on the platform. */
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

/** The slots, from the back of the deck to its front. */
export const stationSlotLayout: StationSlotLayout[] = SLOT_GRID_POSITIONS.map(([x, y], index) => ({
  slotIndex: index + 1,
  ...stationPoint(x, y),
  width: PAD_UNITS * STATION_UNIT_PX,
  height: PAD_UNITS * ISO_RATIO * STATION_UNIT_PX,
}))

/**
 * Scale at which the scene just covers the canvas.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param imageSize Size of the scene.
 * @returns Canvas pixels per scene pixel.
 */
export function getCoverScale(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): number {
  return Math.max(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height)
}

/**
 * Scale at which the whole scene just fits in the canvas.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param imageSize Size of the scene.
 * @returns Canvas pixels per scene pixel.
 */
export function getFitScale(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): number {
  return Math.min(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height)
}

/**
 * The first view of the station canvas: centred, with the whole station in view. Space fills what
 * the scene leaves free.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param imageSize Size of the scene.
 * @returns The scale, and where the scene's top left corner is drawn.
 */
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
