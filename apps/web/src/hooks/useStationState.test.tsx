import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createStationBuilding,
  fetchMapSnapshot,
  fetchStationSnapshot,
  recallMiningOperation,
  startMiningOperation,
  startProduction,
  stopProduction,
  upgradeStationBuilding,
} from '../features/station/api'
import { toMapSnapshot, toStationSnapshot } from '../features/station/snapshotMapping'
import {
  buildFactoryJob,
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
  startProduction: vi.fn(),
  stopProduction: vi.fn(),
  upgradeStationBuilding: vi.fn(),
}))

/** Lets the mocked snapshot promises resolve and React apply their state. */
async function flushLoads() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('dueEventRefreshDelayMs', () => {
  it('waits until a finish time ahead', () => {
    expect(dueEventRefreshDelayMs(5_000, 2_000, null)).toBe(3_000)
    expect(dueEventRefreshDelayMs(5_000, 2_000, 1_500)).toBe(3_000)
  })

  it('reloads at once for a past finish time when no reload started in the last second', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, null)).toBe(0)
    expect(dueEventRefreshDelayMs(1_500, 2_000, 1_000)).toBe(0)
  })

  it('waits until a second after the start of the last reload for a past finish time', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, 2_000)).toBe(1_000)
    expect(dueEventRefreshDelayMs(900, 2_000, 1_500)).toBe(500)
    // A new past finish time (the next cycle of a factory job) waits the gap too.
    expect(dueEventRefreshDelayMs(1_900, 2_000, 1_800)).toBe(800)
  })

  it('keeps the gap for a finish time ahead that falls inside it', () => {
    expect(dueEventRefreshDelayMs(2_200, 2_000, 1_800)).toBe(800)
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

  it('reloads the map only after the station at a finish time, so the map sees the settled station', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)
    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    const upgradingScanner = buildStationBuilding({
      building_type: 'scanner_survey',
      status: 'upgrading',
      upgrade_finish_at: new Date(now.getTime() + 1_000).toISOString(),
      slot_index: 2,
    })
    const upgrading = toStationSnapshot(
      buildStationSnapshotResponse({ buildings: [upgradingScanner] }),
    )
    const upgraded = toStationSnapshot(
      buildStationSnapshotResponse({
        buildings: [{ ...upgradingScanner, level: 2, status: 'idle', upgrade_finish_at: null }],
      }),
    )
    // The reload of the station at the finish time stays open until the test settles it.
    let settleStation: (snapshot: typeof upgraded) => void = () => {}
    vi.mocked(fetchStationSnapshot)
      .mockResolvedValueOnce(upgrading)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settleStation = resolve
          }),
      )

    renderHook(() => useStationState())
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const mapReadsBefore = vi.mocked(fetchMapSnapshot).mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
    // The station has not answered: its settle may not have run, so the map is not read yet.
    expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(mapReadsBefore)

    await act(async () => {
      settleStation(upgraded)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(mapReadsBefore + 1)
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
    await flushLoads()
    expect(result.current.buildings[0]?.status).toBe('constructing')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    await flushLoads()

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
    await flushLoads()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)

    // The first due-event reload runs at once for the past finish time.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await flushLoads()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

    // Its snapshot holds the same finish time: the next reload waits a second.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999)
    })
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    await flushLoads()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(3)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    await flushLoads()
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(6)
  })

  describe('factory jobs', () => {
    const now = new Date('2026-03-11T18:30:00.000Z')

    function refineryWith(job: Parameters<typeof buildFactoryJob>[0] | null) {
      return buildStationBuilding({
        building_type: 'refinery',
        slot_index: 3,
        factory_job: job === null ? null : buildFactoryJob(job),
      })
    }

    function stationWithRefinery(job: Parameters<typeof buildFactoryJob>[0] | null) {
      return toStationSnapshot(buildStationSnapshotResponse({ buildings: [refineryWith(job)] }))
    }

    const runningCycle = {
      cycles_completed: 0,
      cycle_started_at: new Date(now.getTime() - 20_000).toISOString(),
      cycle_finish_at: new Date(now.getTime() + 40_000).toISOString(),
    }

    beforeEach(() => {
      vi.setSystemTime(now)
      vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))
    })

    it('refreshes the station snapshot at the end of a running cycle', async () => {
      vi.mocked(fetchStationSnapshot)
        .mockResolvedValueOnce(stationWithRefinery(runningCycle))
        .mockResolvedValue(
          stationWithRefinery({
            cycles_completed: 1,
            cycle_started_at: new Date(now.getTime() + 40_000).toISOString(),
            cycle_finish_at: new Date(now.getTime() + 100_000).toISOString(),
          }),
        )

      const { result } = renderHook(() => useStationState())
      await flushLoads()
      expect(result.current.buildings[0]?.factoryJob?.cyclesCompleted).toBe(0)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(39_999)
      })
      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      await flushLoads()

      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
      expect(result.current.buildings[0]?.factoryJob?.cyclesCompleted).toBe(1)
    })

    it('waits a second between reloads while each snapshot brings a new cycle end that is past', async () => {
      // The browser clock is ahead of the server: every snapshot runs a later cycle than the one
      // before, but one that, for this browser, has already ended.
      vi.mocked(fetchStationSnapshot).mockImplementation(() =>
        Promise.resolve(
          stationWithRefinery({
            cycle_started_at: new Date(Date.now() - 60_000).toISOString(),
            cycle_finish_at: new Date(Date.now() - 5_000).toISOString(),
          }),
        ),
      )

      renderHook(() => useStationState())
      await flushLoads()
      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)

      // The first due reload runs at once, the next ones a second apart.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      await flushLoads()
      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(999)
      })
      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000)
      })
      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(5)
    })

    it('advances the live clock while a factory job runs, and not while it is blocked', async () => {
      vi.mocked(fetchStationSnapshot).mockResolvedValue(stationWithRefinery(runningCycle))
      const running = renderHook(() => useStationState())
      await flushLoads()
      const firstNow = running.result.current.uiNowMs

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
      })
      expect(running.result.current.uiNowMs).toBeGreaterThanOrEqual(firstNow + 1_000)
      running.unmount()

      vi.mocked(fetchStationSnapshot).mockResolvedValue(
        stationWithRefinery({
          status: 'blocked',
          blocked_reason: 'missing_inputs',
          cycle_started_at: null,
          cycle_finish_at: null,
        }),
      )
      const blocked = renderHook(() => useStationState())
      await flushLoads()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      const blockedNow = blocked.result.current.uiNowMs

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
      })
      expect(blocked.result.current.uiNowMs).toBe(blockedNow)
    })

    it('starts and stops production with the station snapshot each command answers', async () => {
      vi.mocked(fetchStationSnapshot).mockResolvedValue(stationWithRefinery(null))
      vi.mocked(startProduction).mockResolvedValue(
        stationWithRefinery({ ...runningCycle, target_cycles: 5 }),
      )
      vi.mocked(stopProduction).mockResolvedValue(stationWithRefinery(null))

      const { result } = renderHook(() => useStationState())
      await flushLoads()
      const buildingId = result.current.buildings[0]?.id ?? ''
      const order = { blueprintId: 'refine_metal_plates', mode: 'batch', batchCount: 5 } as const

      await act(async () => {
        await result.current.startProductionInBuilding(buildingId, order)
      })
      expect(vi.mocked(startProduction)).toHaveBeenCalledWith(buildingId, order)
      expect(result.current.buildings[0]?.factoryJob?.targetCycles).toBe(5)
      expect(result.current.snapshotRefreshRevision).toBe(1)

      await act(async () => {
        await result.current.stopProductionInBuilding(buildingId)
      })
      expect(vi.mocked(stopProduction)).toHaveBeenCalledWith(buildingId)
      expect(result.current.buildings[0]?.factoryJob).toBeNull()
      expect(result.current.isStationActionPending).toBe(false)
    })

    it('ends the pending state and lets the caller see a failed command', async () => {
      vi.mocked(fetchStationSnapshot).mockResolvedValue(stationWithRefinery(null))
      vi.mocked(startProduction).mockRejectedValue(new Error('refused'))

      const { result } = renderHook(() => useStationState())
      await flushLoads()

      await act(async () => {
        await expect(
          result.current.startProductionInBuilding('any', {
            blueprintId: 'refine_metal_plates',
            mode: 'continuous',
          }),
        ).rejects.toThrow('refused')
      })
      expect(result.current.isStationActionPending).toBe(false)
      expect(result.current.buildings[0]?.factoryJob).toBeNull()
    })
  })
})
