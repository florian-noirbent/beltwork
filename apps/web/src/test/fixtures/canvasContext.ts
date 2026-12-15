import { vi } from 'vitest'

/**
 * Builds a spy for every 2D context method the web app draws with.
 *
 * @returns The spies, typed with the signature of the method each one stands in for.
 */
function createCanvasContextSpies() {
  // Overloaded methods get one signature that is assignable to all their overloads: clip, fill
  // and stroke are only called with the current path, drawImage with an image and coordinates.
  return {
    arc: vi.fn<CanvasRenderingContext2D['arc']>(),
    beginPath: vi.fn<CanvasRenderingContext2D['beginPath']>(),
    clearRect: vi.fn<CanvasRenderingContext2D['clearRect']>(),
    clip: vi.fn<() => void>(),
    drawImage: vi.fn<(image: CanvasImageSource, ...coordinates: number[]) => void>(),
    fill: vi.fn<() => void>(),
    fillRect: vi.fn<CanvasRenderingContext2D['fillRect']>(),
    fillText: vi.fn<CanvasRenderingContext2D['fillText']>(),
    lineTo: vi.fn<CanvasRenderingContext2D['lineTo']>(),
    moveTo: vi.fn<CanvasRenderingContext2D['moveTo']>(),
    restore: vi.fn<CanvasRenderingContext2D['restore']>(),
    roundRect: vi.fn<CanvasRenderingContext2D['roundRect']>(),
    save: vi.fn<CanvasRenderingContext2D['save']>(),
    setLineDash: vi.fn<CanvasRenderingContext2D['setLineDash']>(),
    stroke: vi.fn<() => void>(),
    strokeRect: vi.fn<CanvasRenderingContext2D['strokeRect']>(),
  }
}

export type CanvasContextSpies = ReturnType<typeof createCanvasContextSpies>

/**
 * Builds a 2D context double, because jsdom does not implement canvas rendering. Its drawing
 * methods are spies and its style properties are plain fields, so tests can assert on what was
 * drawn. Members the web app does not use are absent.
 *
 * @returns The double, typed as a 2D context, and its spies for assertions.
 */
export function createCanvasContextDouble(): {
  context: CanvasRenderingContext2D
  spies: CanvasContextSpies
} {
  const spies = createCanvasContextSpies()
  const members: Partial<CanvasRenderingContext2D> = {
    ...spies,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    filter: 'none',
    shadowColor: '',
    shadowBlur: 0,
    globalAlpha: 1,
  }

  // The double implements the members the app uses; the assertion covers the rest of the type.
  return { context: members as CanvasRenderingContext2D, spies }
}

/**
 * Makes every canvas return one shared context double, so a page test can assert on what the page
 * drew across redraws. Call it inside a test or `beforeEach`, after the shared setup has installed
 * its `getContext` spy; the shared teardown restores it.
 *
 * @returns The spies of the shared context double.
 */
export function captureCanvasDrawing(): CanvasContextSpies {
  const { context, spies } = createCanvasContextDouble()
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => context)
  return spies
}
