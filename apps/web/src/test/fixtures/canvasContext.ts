import { vi } from 'vitest'

/** For every 2D context method the web app draws with. */
function createCanvasContextSpies() {
  // Overloaded methods get one signature that is assignable to all their overloads.
  return {
    arc: vi.fn<CanvasRenderingContext2D['arc']>(),
    beginPath: vi.fn<CanvasRenderingContext2D['beginPath']>(),
    clearRect: vi.fn<CanvasRenderingContext2D['clearRect']>(),
    clip: vi.fn<() => void>(),
    closePath: vi.fn<CanvasRenderingContext2D['closePath']>(),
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
    strokeText: vi.fn<CanvasRenderingContext2D['strokeText']>(),
  }
}

export type CanvasContextSpies = ReturnType<typeof createCanvasContextSpies>

/**
 * jsdom does not implement canvas rendering. The drawing methods are spies and the style properties
 * plain fields. Members the web app does not use are absent.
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
 * Makes every canvas return one shared context double. Call it after the shared setup has installed
 * its `getContext` spy.
 */
export function captureCanvasDrawing(): CanvasContextSpies {
  const { context, spies } = createCanvasContextDouble()
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => context)
  return spies
}
