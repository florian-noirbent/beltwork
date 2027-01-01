/**
 * The width of an icon in screen pixels. Zoomed out, it shrinks slower than the map, so the belt
 * does not become a carpet of icons and each one still shows its look. It never grows beyond its
 * full size.
 */
export function zoomedIconSize(fullSizePx: number, scale: number): number {
  return fullSizePx * Math.min(1, Math.cbrt(scale))
}
