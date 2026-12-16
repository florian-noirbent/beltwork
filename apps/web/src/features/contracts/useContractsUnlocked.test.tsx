import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { StationContext } from '../station/stationContext'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import { useContractsUnlocked } from './useContractsUnlocked'

/** Renders the hook for a station with a Trade Dock at a level, or none. */
function renderWithTradeDock(level: number | null) {
  const station = buildStationContextValue({
    buildings: level === null ? [] : [buildBuildingRow({ building_type: 'trade_dock', level })],
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StationContext.Provider value={station}>{children}</StationContext.Provider>
  )
  return renderHook(() => useContractsUnlocked(), { wrapper })
}

describe('useContractsUnlocked', () => {
  it('is false without a Trade Dock, and asks nothing', async () => {
    const api = stubMarketApi()
    const { result } = renderWithTradeDock(null)

    await Promise.resolve()
    expect(result.current).toBe(false)
    expect(api.requestsTo('listContracts')).toHaveLength(0)
  })

  it('is false below the level the API reports', async () => {
    const api = stubMarketApi()
    const { result } = renderWithTradeDock(4)

    await waitFor(() => expect(api.requestsTo('listContracts')).toHaveLength(1))
    expect(result.current).toBe(false)
  })

  it('is true at the level the API reports', async () => {
    stubMarketApi()
    const { result } = renderWithTradeDock(5)

    await waitFor(() => expect(result.current).toBe(true))
  })
})
