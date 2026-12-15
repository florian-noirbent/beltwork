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
import { useStationState } from './useStationState'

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

/** Lets the mount effects of the hook load their snapshots. */
async function flushLoads() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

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

    it('waits a second between reloads while the snapshot keeps a cycle end that is past', async () => {
      // The browser clock is ahead of the server: every snapshot still runs a cycle that, for
      // this browser, has already ended.
      vi.mocked(fetchStationSnapshot).mockImplementation(() =>
        Promise.resolve(
          stationWithRefinery({
            cycle_started_at: new Date(now.getTime() - 60_000).toISOString(),
            cycle_finish_at: new Date(now.getTime() - 5_000).toISOString(),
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
