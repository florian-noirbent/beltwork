/**
 * Where the station scene draws its slots, and the first view of its canvas. The station page
 * (`StationHomePage`) uses them, and so do the end-to-end tests (`e2e/`), which click a slot where
 * the page draws it. The module imports nothing, so both can load it.
 */

export type StationImageSize = {
  width: number
  height: number
}

export const stationImageSize: StationImageSize = {
  width: 1536,
  height: 1024,
}

export type StationSlotLayout = {
  slotIndex: number
  x: number
  y: number
  width: number
  height: number
}

export const stationSlotLayout: StationSlotLayout[] = [
  { slotIndex: 1, x: 520, y: 280, width: 220, height: 160 },
  { slotIndex: 2, x: 775, y: 240, width: 220, height: 160 },
  { slotIndex: 3, x: 1010, y: 280, width: 220, height: 160 },
  { slotIndex: 4, x: 340, y: 420, width: 220, height: 160 },
  { slotIndex: 5, x: 635, y: 415, width: 220, height: 160 },
  { slotIndex: 6, x: 915, y: 415, width: 220, height: 160 },
  { slotIndex: 7, x: 1200, y: 425, width: 220, height: 160 },
  { slotIndex: 8, x: 500, y: 600, width: 220, height: 160 },
  { slotIndex: 9, x: 780, y: 600, width: 220, height: 160 },
  { slotIndex: 10, x: 1065, y: 600, width: 220, height: 160 },
]

/**
 * Scale at which the station image just covers the canvas.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param imageSize Size of the station image.
 * @returns Canvas pixels per image pixel.
 */
export function getCoverScale(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): number {
  return Math.max(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height)
}

/**
 * The first view of the station canvas: centred, zoomed so the station image covers the canvas.
 *
 * @param canvasSize Size of the canvas, in pixels.
 * @param imageSize Size of the station image.
 * @returns The scale, and where the image's top left corner is drawn.
 */
export function getCoveringView(
  canvasSize: { width: number; height: number },
  imageSize: StationImageSize,
): { scale: number; offset: { x: number; y: number } } {
  const coverScale = getCoverScale(canvasSize, imageSize)
  return {
    scale: coverScale,
    offset: {
      x: (canvasSize.width - imageSize.width * coverScale) / 2,
      y: (canvasSize.height - imageSize.height * coverScale) / 2,
    },
  }
}
