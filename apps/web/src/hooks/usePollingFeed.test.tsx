import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { usePollingFeed } from './usePollingFeed'

/**
 * The generic part of the polled feeds (`useMarketFeed`, `useContractsFeed`). The polling, the
 * visibility and the stale snapshot are covered through `useMarketFeed.test.tsx`; these cover what
 * only the generic hook offers.
 */

const POLL_MS = 1_000

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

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

  it('gives the error status when the first load fails', async () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.reject(new Error('down')))

    const { result } = renderHook(() => usePollingFeed(load, POLL_MS))
    await settle()

    expect(result.current).toMatchObject({ status: 'error', snapshot: null, isStale: true })
  })
})
