/**
 * The width of an icon in screen pixels: its full size times the cube root of the map's scale, at
 * most its full size. Zoomed out, it shrinks slower than the map, so the icons do not cover the map
 * and each one still shows its look.
 */
export function zoomedIconSize(fullSizePx: number, scale: number): number {
  return fullSizePx * Math.min(1, Math.cbrt(scale))
}
