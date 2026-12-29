import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cancelStationConstruction,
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
  buildActiveMiningOperation,
  buildFactoryJob,
  buildMapSnapshotResponse,
  buildStationBuilding,
  buildStationSnapshotResponse,
} from '../test/fixtures/apiResponses'
import { dueEventRefreshDelayMs, dueEventReloadsMap } from './useDueEventRefresh'
import { useStationState } from './useStationState'

vi.mock('../features/station/api', () => ({
  cancelStationConstruction: vi.fn(),
  createStationBuilding: vi.fn(),
  fetchMapSnapshot: vi.fn(),
  fetchStationSnapshot: vi.fn(),
  startMiningOperation: vi.fn(),
  recallMiningOperation: vi.fn(),
  startProduction: vi.fn(),
  stopProduction: vi.fn(),
  upgradeStationBuilding: vi.fn(),
}))

/** Lets the mocked snapshot promises resolve. */
async function flushLoads() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('dueEventRefreshDelayMs', () => {
  it('waits until a next change ahead', () => {
    expect(dueEventRefreshDelayMs(5_000, 2_000, null)).toBe(3_000)
    expect(dueEventRefreshDelayMs(5_000, 2_000, 1_500)).toBe(3_000)
  })

  it('reloads at once for a past next change when no reload started in the last second', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, null)).toBe(0)
    expect(dueEventRefreshDelayMs(1_500, 2_000, 1_000)).toBe(0)
  })

  it('waits until a second after the start of the last reload for a past next change', () => {
    expect(dueEventRefreshDelayMs(1_000, 2_000, 2_000)).toBe(1_000)
    expect(dueEventRefreshDelayMs(900, 2_000, 1_500)).toBe(500)
    // A new past next change (the next cycle of a factory job) waits the gap too.
    expect(dueEventRefreshDelayMs(1_900, 2_000, 1_800)).toBe(800)
  })

  it('keeps the gap for a next change ahead that falls inside it', () => {
    expect(dueEventRefreshDelayMs(2_200, 2_000, 1_800)).toBe(800)
  })
})

describe('dueEventReloadsMap', () => {
  const phaseEndingAt = (phaseFinishAt: string | null) => ({ phaseFinishAt })
  const upgradeEndingAt = (upgradeFinishAt: string | null) => ({
    status: 'upgrading' as const,
    upgradeFinishAt,
  })

  it('reloads the map when a mining phase ends at or before the next change', () => {
    const dueAtMs = Date.parse('2026-03-11T18:00:00.000Z')
    expect(dueEventReloadsMap([phaseEndingAt('2026-03-11T18:00:00.000Z')], [], dueAtMs)).toBe(true)
    expect(
      dueEventReloadsMap(
        [phaseEndingAt('2026-03-11T19:00:00.000Z'), phaseEndingAt('2026-03-11T17:59:00.000Z')],
        [],
        dueAtMs,
      ),
    ).toBe(true)
  })

  it('reloads the map when a construction or an upgrade finishes by the next change', () => {
    // A scanner that reaches a new level changes the scan area of the map.
    const dueAtMs = Date.parse('2026-03-11T18:00:00.000Z')
    expect(dueEventReloadsMap([], [upgradeEndingAt('2026-03-11T18:00:00.000Z')], dueAtMs)).toBe(
      true,
    )
    expect(
      dueEventReloadsMap(
        [],
        [{ status: 'constructing', upgradeFinishAt: '2026-03-11T17:00:00.000Z' }],
        dueAtMs,
      ),
    ).toBe(true)
  })

  it('leaves the map when no mining phase ends and no building finishes by the next change', () => {
    const dueAtMs = Date.parse('2026-03-11T18:00:00.000Z')
    expect(dueEventReloadsMap([], [], dueAtMs)).toBe(false)
    expect(dueEventReloadsMap([phaseEndingAt('2026-03-11T18:00:00.001Z')], [], dueAtMs)).toBe(false)
    expect(dueEventReloadsMap([phaseEndingAt(null)], [], dueAtMs)).toBe(false)
    expect(dueEventReloadsMap([], [upgradeEndingAt('2026-03-11T18:00:00.001Z')], dueAtMs)).toBe(
      false,
    )
    expect(dueEventReloadsMap([], [{ status: 'idle', upgradeFinishAt: null }], dueAtMs)).toBe(false)
  })
})

describe('useStationState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(fetchStationSnapshot).mockReset()
    vi.mocked(fetchMapSnapshot).mockReset()
  })

  it('reports a first load that fails, for the station and for the map', async () => {
    vi.mocked(fetchStationSnapshot).mockRejectedValue(new Error('down'))
    vi.mocked(fetchMapSnapshot).mockRejectedValue(new Error('down'))

    const { result } = renderHook(() => useStationState())
    expect(result.current.isMapLoading).toBe(true)
    await flushLoads()

    expect(result.current.inventoryError).toBe('unavailable')
    expect(result.current.playerStation).toBeNull()
    expect(result.current.mapError).toBe('unavailable')
    expect(result.current.isMapLoading).toBe(false)
  })

  it('clears the map error once a later load succeeds', async () => {
    vi.mocked(fetchStationSnapshot).mockResolvedValue(
      toStationSnapshot(buildStationSnapshotResponse()),
    )
    vi.mocked(fetchMapSnapshot).mockRejectedValueOnce(new Error('down'))
    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    const { result } = renderHook(() => useStationState())
    await flushLoads()
    expect(result.current.mapError).toBe('unavailable')

    await act(() => result.current.refreshMapSnapshot())
    expect(result.current.mapError).toBeNull()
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
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [upgradingStorage],
            next_change_at: upgradingStorage.upgrade_finish_at,
          }),
        ),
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
      buildStationSnapshotResponse({
        buildings: [upgradingScanner],
        next_change_at: upgradingScanner.upgrade_finish_at,
      }),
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

  it('raises the refresh revision at a finish time even when the map fails to load', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)
    const upgrading = buildStationBuilding({
      status: 'upgrading',
      upgrade_finish_at: new Date(now.getTime() + 1_000).toISOString(),
    })
    vi.mocked(fetchStationSnapshot)
      .mockResolvedValueOnce(
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [upgrading],
            next_change_at: upgrading.upgrade_finish_at,
          }),
        ),
      )
      .mockResolvedValue(toStationSnapshot(buildStationSnapshotResponse({ next_change_at: null })))
    vi.mocked(fetchMapSnapshot).mockRejectedValue(new Error('down'))

    const { result } = renderHook(() => useStationState())
    await flushLoads()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })

    expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(2)
    expect(result.current.snapshotRefreshRevision).toBe(1)
  })

  it('raises the refresh revision when a page reloads the station', async () => {
    vi.mocked(fetchStationSnapshot).mockResolvedValue(
      toStationSnapshot(buildStationSnapshotResponse({ next_change_at: null })),
    )
    const { result } = renderHook(() => useStationState())
    await flushLoads()
    expect(result.current.snapshotRefreshRevision).toBe(0)

    await act(() => result.current.refreshStationSnapshot())

    expect(result.current.snapshotRefreshRevision).toBe(1)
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
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [constructingStorage],
            next_change_at: constructingStorage.upgrade_finish_at,
          }),
        ),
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

  it('cancels a construction with the snapshot the API answers, and no longer reloads at its finish', async () => {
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
    vi.mocked(fetchStationSnapshot).mockResolvedValue(
      toStationSnapshot(
        buildStationSnapshotResponse({
          buildings: [constructingStorage],
          next_change_at: constructingStorage.upgrade_finish_at,
        }),
      ),
    )
    vi.mocked(cancelStationConstruction).mockResolvedValue(
      toStationSnapshot(buildStationSnapshotResponse({ buildings: [], next_change_at: null })),
    )

    const { result } = renderHook(() => useStationState())
    await flushLoads()
    expect(result.current.buildings).toHaveLength(1)

    await act(async () => {
      await result.current.cancelConstructionById(constructingStorage.id)
    })
    expect(vi.mocked(cancelStationConstruction)).toHaveBeenCalledWith(constructingStorage.id)
    expect(result.current.buildings).toEqual([])
    expect(result.current.isStationActionPending).toBe(false)
    expect(result.current.snapshotRefreshRevision).toBe(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)
  })

  it('reloads once a second, not back to back, while the snapshot keeps a past next change', async () => {
    const now = new Date('2026-03-11T18:30:00.000Z')
    vi.setSystemTime(now)
    vi.mocked(fetchMapSnapshot).mockResolvedValue(toMapSnapshot(buildMapSnapshotResponse()))

    // The browser clock is ahead of the server's: every snapshot still holds the upgrade's finish,
    // past for this browser, as the next change.
    const overdueUpgrade = buildStationBuilding({
      status: 'upgrading',
      upgrade_started_at: new Date(now.getTime() - 60_000).toISOString(),
      upgrade_finish_at: new Date(now.getTime() - 1_000).toISOString(),
    })
    vi.mocked(fetchStationSnapshot).mockImplementation(async () =>
      toStationSnapshot(
        buildStationSnapshotResponse({
          buildings: [overdueUpgrade],
          next_change_at: overdueUpgrade.upgrade_finish_at,
        }),
      ),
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

    // Its snapshot holds the same next change: the next reload waits a second.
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

    /** A station whose next change is the end of the refinery's running cycle, if any. */
    function stationWithRefinery(job: Parameters<typeof buildFactoryJob>[0] | null) {
      const refinery = refineryWith(job)
      return toStationSnapshot(
        buildStationSnapshotResponse({
          buildings: [refinery],
          next_change_at: refinery.factory_job?.cycle_finish_at ?? null,
        }),
      )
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
      // before, but one that has already ended for this browser.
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

    it('reloads the station without the map at a cycle end', async () => {
      vi.mocked(fetchStationSnapshot)
        .mockResolvedValueOnce(stationWithRefinery(runningCycle))
        .mockResolvedValue(stationWithRefinery(null))

      renderHook(() => useStationState())
      await flushLoads()
      expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(40_000)
      })
      await flushLoads()

      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
      expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(1)
    })

    it('reloads the map with the station when a mining phase ends by the next change', async () => {
      const finishAt = new Date(now.getTime() + 40_000).toISOString()
      vi.mocked(fetchStationSnapshot)
        .mockResolvedValueOnce(
          toStationSnapshot(
            buildStationSnapshotResponse({
              active_mining_operations: [
                buildActiveMiningOperation({
                  phase_started_at: now.toISOString(),
                  phase_finish_at: finishAt,
                }),
              ],
              next_change_at: finishAt,
            }),
          ),
        )
        .mockResolvedValue(toStationSnapshot(buildStationSnapshotResponse()))

      renderHook(() => useStationState())
      await flushLoads()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40_000)
      })
      await flushLoads()

      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(2)
      expect(vi.mocked(fetchMapSnapshot)).toHaveBeenCalledTimes(2)
    })

    it('reloads at the next change of the snapshot, not at the finish times it shows', async () => {
      // A cycle end that the snapshot does not name as its next change schedules nothing.
      vi.mocked(fetchStationSnapshot).mockResolvedValue(
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [refineryWith(runningCycle)],
            next_change_at: null,
          }),
        ),
      )

      renderHook(() => useStationState())
      await flushLoads()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000)
      })

      expect(vi.mocked(fetchStationSnapshot)).toHaveBeenCalledTimes(1)
    })

    it('schedules one timer for the next change', async () => {
      // A construction and an upgrade finish at different instants; the snapshot's next change is
      // the earlier one, and one timeout waits for it.
      vi.mocked(fetchStationSnapshot).mockResolvedValue(
        toStationSnapshot(
          buildStationSnapshotResponse({
            buildings: [
              buildStationBuilding({
                building_type: 'refinery',
                slot_index: 3,
                level: 0,
                status: 'constructing',
                upgrade_started_at: now.toISOString(),
                upgrade_finish_at: new Date(now.getTime() + 30_000).toISOString(),
              }),
              buildStationBuilding({
                building_type: 'storage',
                slot_index: 4,
                status: 'upgrading',
                upgrade_started_at: now.toISOString(),
                upgrade_finish_at: new Date(now.getTime() + 90_000).toISOString(),
              }),
            ],
            next_change_at: new Date(now.getTime() + 30_000).toISOString(),
          }),
        ),
      )

      const { unmount } = renderHook(() => useStationState())
      await flushLoads()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      expect(vi.getTimerCount()).toBe(1)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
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
