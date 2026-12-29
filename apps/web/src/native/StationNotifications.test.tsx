import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listener: null as ((state: { isActive: boolean }) => void) | null,
  removeListener: vi.fn(),
  fetchTrips: vi.fn(),
  station: { activeMiningOperations: [], buildings: [] as unknown[], freighterCapacity: 1 },
  askForNotificationsOnce: vi.fn(),
  replaceNotifications: vi.fn(),
}))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (_: string, listener: (state: { isActive: boolean }) => void) => {
      mocks.listener = listener
      return Promise.resolve({ remove: mocks.removeListener })
    },
  },
}))
vi.mock('../features/market/api', () => ({ fetchTrips: mocks.fetchTrips }))
vi.mock('../features/station/useStation', () => ({ useStation: () => mocks.station }))
vi.mock('../features/catalog/useCatalog', () => ({
  useCatalog: () => ({ buildings: { name: () => 'Refinery' } }),
}))
vi.mock('./phoneNotifications', () => mocks)

import { StationNotifications } from './StationNotifications'

const bodies = (call: number) =>
  mocks.replaceNotifications.mock.calls[call][0].map(({ body }: { body: string }) => body)

describe('StationNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.askForNotificationsOnce.mockResolvedValue(undefined)
    mocks.replaceNotifications.mockResolvedValue(undefined)
    mocks.station.buildings = []
    mocks.station.freighterCapacity = 1
  })

  it('leaves the messages when the app closes, the freighters once their trips arrive', async () => {
    const inAnHour = Date.now() + 3_600_000
    mocks.station.buildings = [
      {
        type: 'refinery',
        status: 'constructing',
        upgradeFinishAt: new Date(inAnHour).toISOString(),
        nextLevel: null,
      },
    ]
    mocks.fetchTrips.mockResolvedValue([{ returnAtMs: inAnHour + 7_200_000 }])
    render(<StationNotifications />)
    expect(mocks.askForNotificationsOnce).toHaveBeenCalledTimes(1)

    act(() => mocks.listener?.({ isActive: false }))

    await waitFor(() => expect(mocks.replaceNotifications).toHaveBeenCalledTimes(2))
    expect(bodies(0)).toEqual(['Refinery is ready.'])
    expect(bodies(1)).toEqual(['Refinery is ready.', 'Your freighter is home.'])
  })

  it('leaves nothing for trips that arrive after the player is back', async () => {
    let arrive: (trips: { returnAtMs: number }[]) => void = () => undefined
    mocks.fetchTrips.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    render(<StationNotifications />)
    expect(mocks.askForNotificationsOnce).not.toHaveBeenCalled()

    act(() => mocks.listener?.({ isActive: false }))
    await waitFor(() => expect(mocks.fetchTrips).toHaveBeenCalled())
    act(() => mocks.listener?.({ isActive: true }))
    await act(async () => arrive([{ returnAtMs: Date.now() + 60_000 }]))

    expect(mocks.replaceNotifications).toHaveBeenCalledTimes(1)
  })

  it('keeps its one listener when the first Trade Dock is built, and removes it at the end', async () => {
    mocks.station.freighterCapacity = 0
    const { rerender, unmount } = render(<StationNotifications />)
    const listener = mocks.listener
    act(() => listener?.({ isActive: false }))
    await waitFor(() => expect(mocks.replaceNotifications).toHaveBeenCalledTimes(1))
    expect(mocks.fetchTrips).not.toHaveBeenCalled()

    mocks.station.freighterCapacity = 1
    rerender(<StationNotifications />)
    expect(mocks.listener).toBe(listener)
    expect(mocks.replaceNotifications).toHaveBeenCalledTimes(1)

    unmount()
    await waitFor(() => expect(mocks.removeListener).toHaveBeenCalledTimes(1))
  })
})
