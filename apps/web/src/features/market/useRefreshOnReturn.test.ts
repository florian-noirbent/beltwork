import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTradeTrip } from '../../test/fixtures/marketResponses'
import { toMarketTrip } from './marketModels'
import { useRefreshOnReturn } from './useRefreshOnReturn'

const NOW = Date.parse('2026-12-16T12:00:00.000Z')

function tripBackIn(ms: number, phase: 'returning' | 'completed' = 'returning') {
  return toMarketTrip(
    buildTradeTrip({
      phase,
      launched_at: new Date(NOW - 60_000).toISOString(),
      arrive_at: new Date(NOW - 30_000).toISOString(),
      return_at: new Date(NOW + ms).toISOString(),
    }),
  )
}

describe('useRefreshOnReturn', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('refreshes once, just after the first freighter is home', () => {
    const refresh = vi.fn()
    const trips = [tripBackIn(20_000), tripBackIn(5_000), tripBackIn(1_000, 'completed')]
    renderHook(() => useRefreshOnReturn(trips, refresh))

    vi.advanceTimersByTime(5_000)
    expect(refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('does not ask again for a trip whose return has passed', () => {
    const refresh = vi.fn()
    const trips = [tripBackIn(-1)]
    renderHook(() => useRefreshOnReturn(trips, refresh))

    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })
})
