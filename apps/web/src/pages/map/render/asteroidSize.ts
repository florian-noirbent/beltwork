import { zoomedIconSize } from './zoomedIconSize'

const FULL_SIZE_PX = 36

/** The width of an asteroid's icon in screen pixels. */
export function asteroidIconSize(scale: number): number {
  return zoomedIconSize(FULL_SIZE_PX, scale)
}

/** Asteroids stay as easy to tap at every zoom, however small they are drawn. */
export const ASTEROID_HIT_RADIUS_PX = FULL_SIZE_PX / 2
