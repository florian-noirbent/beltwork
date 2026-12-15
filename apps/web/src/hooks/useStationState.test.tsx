import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createStationBuilding,
  fetchMapSnapshot,
  fetchStationSnapshot,
  recallMiningOperation,
  startMiningOperation,
  upgradeStationBuilding,
} from '../features/station/api'
import { toMapSnapshot, toStationSnapshot } from '../features/station/snapshotMapping'
import {
  buildMapSnapshotResponse,
  buildStationBuilding,
  buildStationSnapshotResponse,
} from '../test/fixtures/apiResponses'
import { dueEventRefreshDelayMs, useStationState } from './useStationState'

vi.mock('../features/station/api', () => ({
  createStationBuilding: vi.fn(),
  fetchMapSnapshot: vi.fn(),
  fetchStationSnapshot: vi.fn(),
  startMiningOperation: vi.fn(),
  recallMiningOperation: vi.fn(),
  upgradeStationBuilding: vi.fn(),
}))

/** Lets the mocked snapshot promises resolve and React apply their state. */
async function flushPromises() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('dueEventRefreshDelayMs', () => {
  it('waits until a finish time ahead', () => {
    expect(dueEventRefreshDelayMs(5_000, 2_000, null)).toBe(3_000)
    expect(dueEventRefreshDelayMs(5_000, 2_000, 1_000)).toBe(3_000)
  })

  it('reloads at once for a past finish time no reload ran for yet', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, null)).toBe(0)
    expect(dueEventRefreshDelayMs(1_500, 2_000, 1_000)).toBe(0)
  })

  it('waits the retry delay for a past finish time a reload already ran for', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, 1_000)).toBe(1_000)
    expect(dueEventRefreshDelayMs(900, 2_000, 1_000)).toBe(1_000)
  })
})

describe('useStationState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(fetchStationSnapshot).mockReset()
    vi.mocked(fetchMapSnapshot).mockReset()
  })

  it('refreshes station snapshot at upgrade finish time', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)

    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    const upgradingStorage = buildStationBuilding({
      building_type: 'storage',
      status: 'upgrading',
      upgrade_finish_at: new Date(now.getTime() + 1_000).toISOString(),
      slot_index: 2,
    })
    vi.mocked(fetchStationSnapshot)
      .mockResolvedValueOnce(
        toStationSnapshot(buildStationSnapshotResponse({ buildings: [upgradingStorage] })),
      )
      .mockResolvedValueOnce(
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [{ ...upgradingStorage, level: 2, status: 'idle', upgrade_finish_at: null }],
          }),
        ),
      )

    const emptyStation = toStationSnapshot(buildStationSnapshotResponse())
    vi.mocked(createStationBuilding).mockResolvedValue(emptyStation)
    vi.mocked(upgradeStationBuilding).mockResolvedValue(emptyStation)
    vi.mocked(startMiningOperation).mockResolvedValue(emptyStation)
    vi.mocked(recallMiningOperation).mockResolvedValue(emptyStation)

    const { result } = renderHook(() => useStationState())

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.buildings[0]?.status).toBe('upgrading')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current.buildings[0]?.status).toBe('idle')
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
  })

  it('refreshes station snapshot at construction finish time', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)
    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    const constructingStorage = buildStationBuilding({
      building_type: 'storage',
      level: 0,
      status: 'constructing',
      upgrade_started_at: new Date(now.getTime() - 1_000).toISOString(),
      upgrade_finish_at: new Date(now.getTime() + 2_000).toISOString(),
    })
    vi.mocked(fetchStationSnapshot)
      .mockResolvedValueOnce(
        toStationSnapshot(buildStationSnapshotResponse({ buildings: [constructingStorage] })),
      )
      .mockResolvedValueOnce(
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [
              {
                ...constructingStorage,
                level: 1,
                status: 'idle',
                upgrade_started_at: null,
                upgrade_finish_at: null,
              },
            ],
          }),
        ),
      )

    const { result } = renderHook(() => useStationState())
    await flushPromises()
    expect(result.current.buildings[0]?.status).toBe('constructing')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    await flushPromises()

    expect(result.current.buildings[0]?.status).toBe('idle')
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
  })

  it('reloads once a second, not back to back, while the snapshot keeps a past finish time', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)
    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    // The API has not applied the upgrade yet: every snapshot still holds its past finish.
    const overdueUpgrade = buildStationBuilding({
      status: 'upgrading',
      upgrade_started_at: new Date(now.getTime() - 60_000).toISOString(),
      upgrade_finish_at: new Date(now.getTime() - 1_000).toISOString(),
    })
    vi.mocked(fetchStationSnapshot).mockImplementation(async () =>
      toStationSnapshot(buildStationSnapshotResponse({ buildings: [overdueUpgrade] })),
    )

    renderHook(() => useStationState())
    await flushPromises()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)

    // The first due-event reload runs at once for the past finish time.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await flushPromises()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

    // Its snapshot holds the same finish time: the next reload waits a second.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999)
    })
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    await flushPromises()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(3)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    await flushPromises()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(6)
  })
})
