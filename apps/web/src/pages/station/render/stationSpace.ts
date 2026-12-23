import { getAsteroidIconPath } from '../../../features/station/iconPaths'
import { createStarLayers } from '../../map/render/ambient'
import { loadImage } from '../../render/loadImage'

/**
 * Space behind the station, drawn on its own canvas under the scene: a soft nebula, stars that
 * twinkle, and a few asteroids that drift across at three distances. The farther ones are smaller,
 * slower and tinted towards the colour of space, so they never compete with the station. It is
 * decoration, in screen pixels: panning and zooming the station leaves it in place.
 */

/** A rock of the sky, in shares of the view and of its height. */
type DriftingAsteroid = {
  path: string
  /** Diameter, as a share of the view's height. */
  size: number
  /** Views crossed in one second. */
  speed: number
  startX: number
  y: number
  angle: number
  /** Radians turned in one second. */
  spin: number
  /** How strongly it takes the colour of space. */
  haze: number
}

/** The three distances: count, size, seconds to cross the view and haze of their asteroids. */
const ASTEROID_LAYERS = [
  { count: 7, size: 0.035, crossingSec: 260, haze: 0.62 },
  { count: 4, size: 0.075, crossingSec: 170, haze: 0.45 },
  { count: 2, size: 0.15, crossingSec: 110, haze: 0.25 },
] as const

const ASTEROID_ICONS = [
  'ast_common_chondrite',
  'ast_carbonaceous',
  'ast_metal_rich',
  'ast_common_chondrite',
]

const HAZE_COLOR = '#16233f'
/** Pixels of an asteroid's tinted copy. */
const ASTEROID_SPRITE_PX = 256
const STAR_TILE_PX = 512
/** Share of the view's width an asteroid travels out of sight before it comes back. */
const MARGIN = 0.15

/** Spreads the values of an index evenly without repeating a pattern (the golden ratio). */
function scatter(index: number, offset: number): number {
  return (index * 0.6180339887 + offset) % 1
}

export function createDriftingAsteroids(): DriftingAsteroid[] {
  let index = 0
  return ASTEROID_LAYERS.flatMap(({ count, size, crossingSec, haze }) =>
    Array.from({ length: count }, (_, position) => {
      index += 1
      const variation = 0.75 + 0.5 * scatter(index, 0.3)
      return {
        path: getAsteroidIconPath(
          ASTEROID_ICONS[index % ASTEROID_ICONS.length],
          `station-sky-${String(index)}`,
        ),
        size: size * variation,
        speed: variation / crossingSec,
        startX: scatter(index, 0.1),
        y: (position + scatter(index, 0.7)) / count,
        angle: scatter(index, 0.5) * Math.PI * 2,
        spin: (scatter(index, 0.9) - 0.5) * 0.1,
        haze,
      }
    }),
  )
}

/**
 * @returns The place of an asteroid at a time: its centre as shares of the view, and its angle. It
 *   leaves on the right, out of sight, and comes back on the left.
 */
export function asteroidAt(asteroid: DriftingAsteroid, timeMs: number) {
  const seconds = timeMs / 1000
  const span = 1 + MARGIN * 2
  return {
    x: ((asteroid.startX * span + asteroid.speed * seconds) % span) - MARGIN,
    y: asteroid.y + 0.01 * Math.sin(seconds * 0.05 + asteroid.angle),
    angle: asteroid.angle + asteroid.spin * seconds,
  }
}

/** What the sky keeps from one frame to the next. */
export type StationSky = {
  stars: ReturnType<typeof createStarLayers>
  asteroids: DriftingAsteroid[]
  images: Map<string, HTMLImageElement>
  /** Asteroids with their haze painted in, by image and haze, once their image is loaded. */
  sprites: Map<string, HTMLCanvasElement>
}

export function createStationSky(): StationSky {
  return {
    stars: createStarLayers(11),
    asteroids: createDriftingAsteroids(),
    images: new Map(),
    sprites: new Map(),
  }
}

function asteroidSprite(sky: StationSky, asteroid: DriftingAsteroid): HTMLCanvasElement | null {
  const key = `${asteroid.path}@${String(asteroid.haze)}`
  const existing = sky.sprites.get(key)
  if (existing) {
    return existing
  }
  const image = loadImage(asteroid.path, sky.images, () => {})
  if (!image.complete || image.naturalWidth <= 0) {
    return null
  }
  const sprite = document.createElement('canvas')
  sprite.width = ASTEROID_SPRITE_PX
  sprite.height = ASTEROID_SPRITE_PX
  const context = sprite.getContext('2d')
  if (!context) {
    return null
  }
  context.drawImage(image, 0, 0, sprite.width, sprite.height)
  context.globalCompositeOperation = 'source-atop'
  context.globalAlpha = asteroid.haze
  context.fillStyle = HAZE_COLOR
  context.fillRect(0, 0, sprite.width, sprite.height)
  sky.sprites.set(key, sprite)
  return sprite
}

export function drawStationSpace(
  context: CanvasRenderingContext2D,
  { width, height }: { width: number; height: number },
  sky: StationSky,
  timeMs: number,
) {
  const background = context.createLinearGradient(0, 0, 0, height)
  background.addColorStop(0, '#070d1d')
  background.addColorStop(1, '#0c1730')
  context.fillStyle = background
  context.fillRect(0, 0, width, height)
  const reach = Math.max(width, height)
  drawCloud(context, width * 0.86, height * 0.12, reach * 0.5, 'rgba(28, 90, 120, 0.34)')
  drawCloud(context, width * 0.08, height * 0.9, reach * 0.45, 'rgba(58, 44, 102, 0.3)')

  for (const layer of sky.stars) {
    for (const star of layer.stars) {
      const twinkle = 0.75 + 0.25 * Math.sin(timeMs / 900 + star.phase)
      context.fillStyle = star.warm
        ? `rgba(255, 226, 190, ${star.alpha * twinkle})`
        : `rgba(205, 225, 255, ${star.alpha * twinkle})`
      const size = star.radius * 1.6
      for (let x = star.x; x < width; x += STAR_TILE_PX) {
        for (let y = star.y; y < height; y += STAR_TILE_PX) {
          context.fillRect(x, y, size, size)
        }
      }
    }
  }

  for (const asteroid of sky.asteroids) {
    const sprite = asteroidSprite(sky, asteroid)
    if (!sprite) {
      continue
    }
    const place = asteroidAt(asteroid, timeMs)
    const size = asteroid.size * height
    context.save()
    context.translate(place.x * width, place.y * height)
    context.rotate(place.angle)
    context.drawImage(sprite, -size / 2, -size / 2, size, size)
    context.restore()
  }
}

function drawCloud(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, 'rgba(10, 18, 38, 0)')
  context.fillStyle = gradient
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
}
