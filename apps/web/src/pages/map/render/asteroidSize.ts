const FULL_SIZE_PX = 36

/**
 * The width of an asteroid's icon in screen pixels. Zoomed out, it shrinks slower than the map, so
 * the belt does not become a carpet of icons and a rock still shows its type. It never grows beyond
 * its full size.
 */
export function asteroidIconSize(scale: number): number {
  return FULL_SIZE_PX * Math.min(1, Math.cbrt(scale))
}

/** Asteroids stay as easy to tap at every zoom, however small they are drawn. */
export const ASTEROID_HIT_RADIUS_PX = FULL_SIZE_PX / 2
