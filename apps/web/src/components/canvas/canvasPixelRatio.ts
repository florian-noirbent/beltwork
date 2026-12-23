/** Above this, more pixels cost time on every frame and are hard to see. */
const MAX_PIXEL_RATIO = 2

/** Canvas pixels to use for one CSS pixel, so the art stays sharp on a high-density screen. */
export function canvasPixelRatio(): number {
  return Math.min(MAX_PIXEL_RATIO, Math.max(1, window.devicePixelRatio || 1))
}
