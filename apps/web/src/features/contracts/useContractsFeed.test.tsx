import { apiRoutes } from '@beltwork/contracts'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { routeResponse } from '../../test/fixtures/apiResponses'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { MARS_CONTRACT_ID } from '../../test/fixtures/contractResponses'
import { useContractsFeed } from './useContractsFeed'

const HOUR_MS = 60 * 60 * 1_000

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

describe('useContractsFeed', () => {
  it('loads the current week once with the names of its issuers, and again on refresh', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()

    const { result } = renderHook(() => useContractsFeed(null))
    await settle()

    expect(result.current.snapshot?.contracts.map((contract) => contract.id)).toContain(
      MARS_CONTRACT_ID,
    )
    expect(result.current.snapshot?.issuers.map((issuer) => issuer.name)).toEqual([
      'Ares Freight Depot',
      'Tranquility Relay',
    ])
    expect(api.requestsTo('listContracts')[0]?.url.search).toBe('')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR_MS)
    })
    expect(api.requestsTo('listContracts')).toHaveLength(1)

    act(() => result.current.refresh())
    await settle()
    expect(api.requestsTo('listContracts')).toHaveLength(2)
  })

  it('loads a past week once, by its date', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()

    renderHook(() => useContractsFeed('2026-12-28'))
    await settle()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR_MS)
    })

    expect(api.requestsTo('listContracts')).toHaveLength(1)
    expect(api.requestsTo('listContracts')[0]?.url.searchParams.get('week')).toBe('2026-12-28')
  })

  it('gives no snapshot for a week the API does not have', async () => {
    vi.useFakeTimers()
    stubMarketApi({
      listContracts: () =>
        routeResponse(apiRoutes.contract.listContracts, 404, { error: 'contract_week_not_found' }),
    })

    const { result } = renderHook(() => useContractsFeed('2020-01-06'))
    await settle()

    expect(result.current).toMatchObject({ status: 'ready', snapshot: null })
  })
})
