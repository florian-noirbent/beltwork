import type { MapScanArea } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/**
 * The ambient layer of the map, drawn on its own canvas under the entities: deep space with a
 * faint nebula, three layers of stars that drift with the camera at different speeds (parallax),
 * a faint coordinate grid, the slow sweep of the scanner over the scan area, and a soft glow under
 * the entity the pointer is on or the one selected.
 *
 * Everything here is decoration. The entities, the scan disk and the routes that carry meaning stay
 * on the main canvas (`mapCanvas.ts`), drawn the same with or without this layer.
 */

/** A star of a layer, in the layer's own tile of `STAR_TILE_PX` pixels. */
type Star = { x: number; y: number; radius: number; alpha: number; phase: number; warm: boolean }

/** One layer of stars, and how far it moves when the camera moves one pixel. */
type StarLayer = { stars: Star[]; parallax: number }

/** Size of the square of sky each star layer repeats, in screen pixels. */
const STAR_TILE_PX = 512

/** Spacing of the coordinate grid, in map units. */
const GRID_UNITS = 1000

/** How long the scanner takes for one turn, in milliseconds. */
const SWEEP_PERIOD_MS = 9000

/** Width of the scanner's trailing wedge, in radians. */
const SWEEP_WEDGE = Math.PI / 3

/** A deterministic random source, so the sky is the same on every visit. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Builds the three star layers: many faint distant stars that barely move, fewer brighter ones
 * that drift more, and a handful of near ones.
 */
export function createStarLayers(seed = 7): StarLayer[] {
  const random = seededRandom(seed)
  const layer = (count: number, parallax: number, minRadius: number, maxRadius: number) => ({
    parallax,
    stars: Array.from({ length: count }, () => ({
      x: random() * STAR_TILE_PX,
      y: random() * STAR_TILE_PX,
      radius: minRadius + random() * (maxRadius - minRadius),
      alpha: 0.25 + random() * 0.6,
      phase: random() * Math.PI * 2,
      warm: random() < 0.18,
    })),
  })
  return [layer(140, 0.04, 0.35, 0.8), layer(60, 0.1, 0.6, 1.2), layer(18, 0.22, 0.9, 1.7)]
}

/**
 * Paints the nebula once, on a small offscreen canvas that the layer stretches over the view: a
 * few soft clouds of cyan, violet and brass on near-black navy.
 *
 * @returns The canvas, or `null` where no 2D context is available (tests).
 */
export function createNebula(size = 256): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null
  }
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context || typeof context.createRadialGradient !== 'function') {
    return null
  }
  context.fillStyle = '#060a13'
  context.fillRect(0, 0, size, size)
  const clouds: Array<[number, number, number, string]> = [
    [0.22, 0.3, 0.55, 'rgba(46, 197, 205, 0.12)'],
    [0.78, 0.22, 0.45, 'rgba(110, 120, 220, 0.1)'],
    [0.62, 0.78, 0.6, 'rgba(242, 182, 94, 0.06)'],
    [0.15, 0.85, 0.4, 'rgba(110, 168, 255, 0.07)'],
  ]
  for (const [x, y, radius, color] of clouds) {
    const gradient = context.createRadialGradient(
      x * size,
      y * size,
      0,
      x * size,
      y * size,
      radius * size,
    )
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, 'rgba(6, 10, 19, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  return canvas
}

/** What the ambient layer needs to know about the entity under the pointer or selected. */
export type AmbientFocus = {
  /** Centre on screen, in pixels. */
  x: number
  y: number
  /** Radius of the entity's icon on screen, in pixels. */
  radius: number
  /** Whether it is the selection (a steady, stronger glow) or only hovered. */
  selected: boolean
}

export type AmbientFrame = {
  width: number
  height: number
  camera: CameraState
  scanArea: MapScanArea | null
  focus: readonly AmbientFocus[]
  /** Milliseconds since the layer started; frozen at 0 when motion is reduced. */
  timeMs: number
}

/**
 * Draws one frame of the ambient layer.
 *
 * @param context The 2D context of the ambient canvas.
 * @param frame The view and what to highlight.
 * @param stars The star layers of `createStarLayers`.
 * @param nebula The nebula of `createNebula`, or `null` to draw the plain background.
 */
export function drawAmbientFrame(
  context: CanvasRenderingContext2D,
  frame: AmbientFrame,
  stars: readonly StarLayer[],
  nebula: HTMLCanvasElement | null,
): void {
  const { width, height, camera, timeMs } = frame
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.globalAlpha = 1
  context.fillStyle = '#060a13'
  context.fillRect(0, 0, width, height)

  if (nebula) {
    // The nebula drifts very slowly with the camera, and overscans the view so it never shows
    // an edge.
    const span = Math.max(width, height) * 1.6
    const driftX = (camera.offsetX * 0.02) % (span * 0.1)
    const driftY = (camera.offsetY * 0.02) % (span * 0.1)
    context.imageSmoothingEnabled = true
    context.drawImage(nebula, (width - span) / 2 + driftX, (height - span) / 2 + driftY, span, span)
  }

  for (const layer of stars) {
    const shiftX = positiveModulo(camera.offsetX * layer.parallax, STAR_TILE_PX)
    const shiftY = positiveModulo(camera.offsetY * layer.parallax, STAR_TILE_PX)
    for (let tileX = -STAR_TILE_PX; tileX < width + STAR_TILE_PX; tileX += STAR_TILE_PX) {
      for (let tileY = -STAR_TILE_PX; tileY < height + STAR_TILE_PX; tileY += STAR_TILE_PX) {
        for (const star of layer.stars) {
          const x = tileX + star.x + shiftX
          const y = tileY + star.y + shiftY
          if (x < -2 || y < -2 || x > width + 2 || y > height + 2) {
            continue
          }
          const twinkle = 0.75 + 0.25 * Math.sin(timeMs / 1400 + star.phase)
          context.globalAlpha = star.alpha * twinkle
          context.fillStyle = star.warm ? '#f5ca7e' : '#dbe8ff'
          context.beginPath()
          context.arc(x, y, star.radius, 0, Math.PI * 2)
          context.fill()
        }
      }
    }
  }
  context.globalAlpha = 1

  drawGrid(context, frame)
  drawScanSweep(context, frame)
  for (const focus of frame.focus) {
    drawFocusGlow(context, focus, timeMs)
  }
}

function positiveModulo(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus
}

/** A faint grid every `GRID_UNITS` map units, fading out when zoomed far out. */
function drawGrid(context: CanvasRenderingContext2D, { width, height, camera }: AmbientFrame) {
  const step = GRID_UNITS * camera.scale
  if (step < 24) {
    return
  }
  const alpha = Math.min(0.07, ((step - 24) / 200) * 0.07)
  context.save()
  context.strokeStyle = `rgba(150, 180, 220, ${alpha})`
  context.lineWidth = 1
  context.beginPath()
  for (let x = positiveModulo(camera.offsetX, step); x < width; x += step) {
    context.moveTo(Math.round(x) + 0.5, 0)
    context.lineTo(Math.round(x) + 0.5, height)
  }
  for (let y = positiveModulo(camera.offsetY, step); y < height; y += step) {
    context.moveTo(0, Math.round(y) + 0.5)
    context.lineTo(width, Math.round(y) + 0.5)
  }
  context.stroke()
  context.restore()
}

/** The scanner's beam: a cyan wedge that turns slowly over the scan area, brightest at its edge. */
function drawScanSweep(context: CanvasRenderingContext2D, frame: AmbientFrame) {
  const { scanArea, camera, timeMs } = frame
  if (scanArea === null) {
    return
  }
  const x = scanArea.x * camera.scale + camera.offsetX
  const y = scanArea.y * camera.scale + camera.offsetY
  const radius = scanArea.rangeUnits * camera.scale
  if (radius < 8) {
    return
  }

  const angle = ((timeMs % SWEEP_PERIOD_MS) / SWEEP_PERIOD_MS) * Math.PI * 2
  context.save()
  context.beginPath()
  context.moveTo(x, y)
  context.arc(x, y, radius, angle - SWEEP_WEDGE, angle)
  context.closePath()
  context.clip()
  if (typeof context.createConicGradient === 'function') {
    const gradient = context.createConicGradient(angle - SWEEP_WEDGE, x, y)
    gradient.addColorStop(0, 'rgba(91, 224, 230, 0)')
    gradient.addColorStop(SWEEP_WEDGE / (Math.PI * 2), 'rgba(91, 224, 230, 0.16)')
    gradient.addColorStop(SWEEP_WEDGE / (Math.PI * 2) + 0.001, 'rgba(91, 224, 230, 0)')
    context.fillStyle = gradient
  } else {
    context.fillStyle = 'rgba(91, 224, 230, 0.06)'
  }
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  context.restore()

  // The leading edge of the beam.
  context.save()
  context.strokeStyle = 'rgba(129, 231, 237, 0.35)'
  context.lineWidth = 1
  context.beginPath()
  context.moveTo(x, y)
  context.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius)
  context.stroke()
  context.restore()
}

/** A soft halo under a hovered or selected entity; the selection's breathes slowly. */
function drawFocusGlow(context: CanvasRenderingContext2D, focus: AmbientFocus, timeMs: number) {
  const pulse = focus.selected ? 0.85 + 0.15 * Math.sin(timeMs / 600) : 1
  const radius = focus.radius * (focus.selected ? 2.1 : 1.8) * pulse
  const gradient = context.createRadialGradient(focus.x, focus.y, 0, focus.x, focus.y, radius)
  gradient.addColorStop(0, `rgba(91, 224, 230, ${focus.selected ? 0.32 : 0.22})`)
  gradient.addColorStop(1, 'rgba(91, 224, 230, 0)')
  context.fillStyle = gradient
  context.beginPath()
  context.arc(focus.x, focus.y, radius, 0, Math.PI * 2)
  context.fill()
}
