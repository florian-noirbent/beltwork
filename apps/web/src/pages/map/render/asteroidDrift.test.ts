import { describe, expect, it, vi } from 'vitest'
import { drawDriftArrow, driftAsteroids, rigTarget } from './asteroidDrift'

const HOUR_MS = 3_600_000
const worldBounds = { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 }

describe('driftAsteroids', () => {
  const asteroid = {
    id: 'asteroid-1',
    x: 1_190,
    y: 1_000,
    positionedAtMs: 5 * HOUR_MS,
    drift: { x: 20, y: 0 },
    isScanned: false,
  }
  const snapshot = {
    asteroids: [asteroid],
    scanArea: { x: 1_000, y: 1_000, rangeUnits: 200 },
    worldBounds,
  }

  it('places each asteroid at the instant and tells whether it is in range then', () => {
    expect(driftAsteroids(snapshot, 5 * HOUR_MS)).toMatchObject([{ x: 1_190, inScanRange: true }])
    expect(driftAsteroids(snapshot, 6 * HOUR_MS)).toMatchObject([{ x: 1_210, inScanRange: false }])
  })

  it('has nothing in range without a scan area', () => {
    expect(driftAsteroids({ ...snapshot, scanArea: null }, 5 * HOUR_MS)).toMatchObject([
      { inScanRange: false },
    ])
  })
})

describe('rigTarget', () => {
  it('is the asteroid itself while it stays on the map', () => {
    const target = rigTarget({ x: 500, y: 600, drift: { x: 60, y: 0 } }, 0, HOUR_MS, worldBounds)
    expect(target).toEqual({ x: 500, y: 600 })
  })

  it('stays beyond the edge that the asteroid crossed during the trip', () => {
    // It was at 9,980 at the launch and has come back in at 40.
    const target = rigTarget({ x: 40, y: 600, drift: { x: 60, y: 0 } }, 0, HOUR_MS, worldBounds)
    expect(target).toEqual({ x: 10_040, y: 600 })
  })
})

describe('drawDriftArrow', () => {
  function drawArrow(drift: { x: number; y: number }) {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn<(x: number, y: number) => void>(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn<(text: string, x: number, y: number) => void>(),
    }
    drawDriftArrow(
      context as unknown as CanvasRenderingContext2D,
      { scale: 0.5, offsetX: 10, offsetY: 20 },
      { x: 100, y: 200, drift },
    )
    return context
  }

  it('points along the drift, longer for a faster asteroid, with the speed at its tip', () => {
    const tipOf = (context: ReturnType<typeof drawArrow>) => context.moveTo.mock.calls[1]!
    const slow = drawArrow({ x: 20, y: 0 })
    const fast = drawArrow({ x: 60, y: 0 })

    // The asteroid is drawn at (60, 120).
    expect(tipOf(slow)[0]).toBeGreaterThan(60)
    expect(tipOf(slow)[1]).toBe(120)
    expect(tipOf(fast)[0]).toBeGreaterThan(tipOf(slow)[0])
    expect(slow.fillText.mock.calls[0]![0]).toBe('20 units/h')
  })

  it('draws nothing for an asteroid that stands still', () => {
    expect(drawArrow({ x: 0, y: 0 }).stroke).not.toHaveBeenCalled()
  })
})
