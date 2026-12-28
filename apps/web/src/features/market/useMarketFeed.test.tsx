import { apiRoutes } from '@beltwork/contracts'
import { act, render, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { stubEventSource } from '../../test/fixtures/eventSource'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildHubsResponse } from '../../test/fixtures/marketResponses'
import { LiveUpdatesProvider } from '../liveUpdates/LiveUpdatesProvider'
import { MarketCacheProvider } from './MarketCacheProvider'
import { useMarketFeed } from './useMarketFeed'

/** And tells the listeners. */
function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** And lets the requests it starts settle. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('useMarketFeed', () => {
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
  })

  it('loads the hubs, the trips and the wallet once, and never polls', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()

    const { result } = renderHook(() => useMarketFeed())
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

    await advance(10 * 60_000)
    expect(api.requestsTo('listHubs')).toHaveLength(1)
    expect(api.requestsTo('listTrips')).toHaveLength(1)
  })

  it('does not load again when the page is hidden and visible again', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()
    renderHook(() => useMarketFeed())
    await settle()

    act(() => setVisibility('hidden'))
    act(() => setVisibility('visible'))
    await advance(60_000)
    expect(api.requestsTo('listHubs')).toHaveLength(1)
  })

  it('waits for the page to be visible before its first load', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    const api = stubMarketApi()

    const { result } = renderHook(() => useMarketFeed())
    await advance(60_000)
    expect(api.requests).toEqual([])
    expect(result.current.status).toBe('loading')

    act(() => setVisibility('visible'))
    await settle()
    expect(api.requestsTo('listHubs')).toHaveLength(1)
    expect(result.current.status).toBe('ready')
  })

  it('loads again on refresh, and keeps the last snapshot marked stale when that load fails', async () => {
    vi.useFakeTimers()
    let failing = false
    const api = stubMarketApi({
      listHubs: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
    })
    const { result } = renderHook(() => useMarketFeed())
    await settle()

    failing = true
    act(() => result.current.refresh())
    await settle()
    expect(api.requestsTo('listHubs')).toHaveLength(2)
    expect(result.current.status).toBe('ready')
    expect(result.current.isStale).toBe(true)
    expect(result.current.snapshot?.hubs).toHaveLength(2)

    failing = false
    act(() => result.current.refresh())
    await settle()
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
    const { result } = renderHook(() => useMarketFeed())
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

    const { result } = renderHook(() => useMarketFeed())
    await settle()

    expect(result.current.snapshot?.trips).toEqual([])
    expect(result.current.snapshot?.wallet).toBeNull()
  })
})

describe('useMarketFeed before its load ends', () => {
  /** Answers when the test calls `answer`. */
  function heldTrips() {
    let answer: (response: Response) => void = () => {}
    const listTrips = () => new Promise<Response>((resolve) => (answer = resolve))
    return { listTrips, answer: (response: Response) => answer(response) }
  }

  it('shows the hubs while the trips still load', async () => {
    vi.useFakeTimers()
    const { listTrips, answer } = heldTrips()
    stubMarketApi({ listTrips })
    const { result } = renderHook(() => useMarketFeed())
    await settle()

    expect(result.current.status).toBe('ready')
    expect(result.current.snapshot?.hubs).toHaveLength(2)
    expect(result.current.snapshot?.trips).toBeNull()

    answer(routeResponse(apiRoutes.trade.listTrips, 200, { trips: [] }))
    await settle()
    expect(result.current.snapshot?.trips).toEqual([])
  })

  it('fails when the trips fail after the hubs', async () => {
    vi.useFakeTimers()
    const { listTrips, answer } = heldTrips()
    stubMarketApi({ listTrips })
    const { result } = renderHook(() => useMarketFeed())
    await settle()

    answer(requestErrorResponse(500, { error: 'internal_error' }))
    await settle()
    expect(result.current.status).toBe('error')
    expect(result.current.snapshot).toBeNull()
  })

  it('shows the snapshot of the last visit, then the new one', async () => {
    vi.useFakeTimers()
    const api = stubMarketApi()
    const seen: string[] = []
    function Visit() {
      const feed = useMarketFeed()
      seen.push(`${feed.status} ${feed.isFromCache ? 'cached' : 'loaded'}`)
      return null
    }
    const view = (visit: number | null) => (
      <MarketCacheProvider>{visit === null ? null : <Visit key={visit} />}</MarketCacheProvider>
    )
    const { rerender } = render(view(1))
    await settle()
    expect(seen[0]).toBe('loading loaded')

    rerender(view(null))
    seen.length = 0
    rerender(view(2))
    expect(seen[0]).toBe('ready cached')
    await settle()
    expect(seen.at(-1)).toBe('ready loaded')
    expect(api.requestsTo('listHubs')).toHaveLength(2)
  })
})

describe('useMarketFeed with the live update stream', () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LiveUpdatesProvider>{children}</LiveUpdatesProvider>
  )

  it('loads neither when the stream opens or breaks nor after its events', async () => {
    vi.useFakeTimers()
    const sources = stubEventSource()
    const api = stubMarketApi()
    renderHook(() => useMarketFeed(), { wrapper })
    await settle()
    expect(api.requestsTo('listHubs')).toHaveLength(1)

    act(() => sources.latest().open())
    await settle()
    act(() => sources.latest().emit('journal', {}))
    await settle()
    act(() => sources.latest().drop())
    await advance(60_000)

    expect(api.requestsTo('listHubs')).toHaveLength(1)
  })
})
