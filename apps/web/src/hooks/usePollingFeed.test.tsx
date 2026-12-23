import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePollingFeed } from './usePollingFeed'

/**
 * The generic part of the feeds (`useMarketFeed`, `useContractsFeed`, `useLiveFeed`). The polling, the
 * visibility and the stale snapshot are covered through `useMarketFeed.test.tsx`; these cover what
 * only the generic hook offers.
 */

const POLL_MS = 1_000

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
})

describe('usePollingFeed', () => {
  it('loads once and does not poll when pollMs is null, and loads again on refresh', async () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.resolve('snapshot'))

    const { result } = renderHook(() => usePollingFeed(load, null))
    await settle()
    expect(result.current).toMatchObject({ status: 'ready', snapshot: 'snapshot' })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 10)
    })
    expect(load).toHaveBeenCalledTimes(1)

    act(() => result.current.refresh())
    await settle()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not load again when the page becomes visible again and pollMs is null', async () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.resolve('snapshot'))

    renderHook(() => usePollingFeed(load, null))
    await settle()
    setVisibility('hidden')
    setVisibility('visible')
    await settle()

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('waits for the page to be visible for its one load when pollMs is null', async () => {
    vi.useFakeTimers()
    setVisibility('hidden')
    const load = vi.fn(() => Promise.resolve('snapshot'))

    const { result } = renderHook(() => usePollingFeed(load, null))
    await settle()
    expect(load).not.toHaveBeenCalled()

    setVisibility('visible')
    await settle()
    expect(load).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ status: 'ready', snapshot: 'snapshot' })
  })

  it('gives the error status when the first load fails', async () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.reject(new Error('down')))

    const { result } = renderHook(() => usePollingFeed(load, POLL_MS))
    await settle()

    expect(result.current).toMatchObject({ status: 'error', snapshot: null, isStale: true })
  })
})
