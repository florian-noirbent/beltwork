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
import { useStationState } from './useStationState'

vi.mock('../features/station/api', () => ({
  createStationBuilding: vi.fn(),
  fetchMapSnapshot: vi.fn(),
  fetchStationSnapshot: vi.fn(),
  startMiningOperation: vi.fn(),
  recallMiningOperation: vi.fn(),
  upgradeStationBuilding: vi.fn(),
}))

describe('useStationState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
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
})
