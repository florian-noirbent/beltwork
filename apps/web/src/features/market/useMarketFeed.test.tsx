import { apiRoutes } from '@beltwork/contracts'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildHubsResponse } from '../../test/fixtures/marketResponses'
import { useMarketFeed } from './useMarketFeed'

const POLL_MS = 1_000

/** Sets what `document.visibilityState` answers, and tells the listeners. */
function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

/** Lets the pending requests and their state updates settle. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

describe('useMarketFeed', () => {
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
  })

  it('loads the hubs, the trips and the wallet, then polls while the page is visible', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()

    const { result } = renderHook(() => useMarketFeed(POLL_MS))
    expect(result.current.status).toBe('loading')
    await settle()

    expect(result.current.status).toBe('ready')
    expect(result.current.snapshot?.hubs.map((hub) => hub.id)).toEqual([
      'ares_depot',
      'tranquility_relay',
    ])
    expect(result.current.snapshot?.tradeDock).toEqual({
      level: 1,
      commissionRate: 0.05,
      cargoUnits: 500,
      maxActiveFreighters: 1,
    })
    expect(result.current.snapshot?.wallet).toEqual({ balanceCredits: 5_000, inTransitCredits: 0 })
    expect(api.requestsTo('listHubs')).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })
    expect(api.requestsTo('listHubs')).toHaveLength(2)
    expect(api.requestsTo('listTrips')).toHaveLength(2)
  })

  it('stops polling while the page is hidden, and loads at once when it is visible again', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()
    renderHook(() => useMarketFeed(POLL_MS))
    await settle()
    expect(api.requestsTo('listHubs')).toHaveLength(1)

    act(() => setVisibility('hidden'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    })
    expect(api.requestsTo('listHubs')).toHaveLength(1)

    act(() => setVisibility('visible'))
    await settle()
    expect(api.requestsTo('listHubs')).toHaveLength(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })
    expect(api.requestsTo('listHubs')).toHaveLength(3)
  })

  it('sends nothing when it mounts on a hidden page', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    const api = stubMarketApi()

    const { result } = renderHook(() => useMarketFeed(POLL_MS))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    })

    expect(api.requests).toEqual([])
    expect(result.current.status).toBe('loading')
  })

  it('keeps the last snapshot and marks it stale when a poll fails', async () => {
    vi.useFakeTimers()
    let failing = false
    stubMarketApi({
      listHubs: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
    })
    const { result } = renderHook(() => useMarketFeed(POLL_MS))
    await settle()

    failing = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })

    expect(result.current.status).toBe('ready')
    expect(result.current.isStale).toBe(true)
    expect(result.current.snapshot?.hubs).toHaveLength(2)

    failing = false
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })
    expect(result.current.isStale).toBe(false)
  })

  it('fails when the first load fails, and loads again on refresh', async () => {
    vi.useFakeTimers()
    let failing = true
    const api = stubMarketApi({
      listHubs: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
    })
    const { result } = renderHook(() => useMarketFeed(POLL_MS))
    await settle()
    expect(result.current.status).toBe('error')
    expect(result.current.snapshot).toBeNull()

    failing = false
    act(() => result.current.refresh())
    await settle()

    expect(result.current.status).toBe('ready')
    expect(api.requestsTo('listHubs')).toHaveLength(2)
  })

  it('shows no trip to a player without a station and no wallet to one without a ledger', async () => {
    vi.useFakeTimers()
    stubMarketApi({
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 404, { error: 'station_not_found' }),
      getWallet: () =>
        routeResponse(apiRoutes.wallet.getWallet, 404, { error: 'wallet_not_found' }),
    })

    const { result } = renderHook(() => useMarketFeed(POLL_MS))
    await settle()

    expect(result.current.snapshot?.trips).toEqual([])
    expect(result.current.snapshot?.wallet).toBeNull()
  })
})
