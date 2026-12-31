import { apiRoutes, PRESENCE_INTERVAL_MS } from '@beltwork/contracts'
import { fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAYER_PRESENT_MS } from '../../api/playerPresence'
import { usePresence } from './usePresence'

const fetchMock = vi.fn(() => Promise.reject(new TypeError('no network')))

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  fireEvent.pointerDown(window)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('usePresence', () => {
  it('tells the API every minute that the player is there, also after a failure', async () => {
    renderHook(() => usePresence())
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(2 * PRESENCE_INTERVAL_MS)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(apiRoutes.presence.record.path),
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('says nothing while nobody uses the page', async () => {
    renderHook(() => usePresence())
    await vi.advanceTimersByTimeAsync(PLAYER_PRESENT_MS)
    fetchMock.mockClear()

    await vi.advanceTimersByTimeAsync(5 * PRESENCE_INTERVAL_MS)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stops with the page', async () => {
    const { unmount } = renderHook(() => usePresence())
    unmount()

    await vi.advanceTimersByTimeAsync(PRESENCE_INTERVAL_MS)

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
