import { vi } from 'vitest'

/** Stands in for the chart of `lightweight-charts`, whose `createChart` the test setup mocks. */
export function createChartDouble() {
  const timeScale = { fitContent: vi.fn() }
  return {
    addSeries: vi.fn(() => ({ setData: vi.fn() })),
    removeSeries: vi.fn(),
    subscribeCrosshairMove: vi.fn(),
    timeScale: () => timeScale,
    remove: vi.fn(),
  }
}

export type ChartDouble = ReturnType<typeof createChartDouble>
