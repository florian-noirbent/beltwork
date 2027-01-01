import type { ObjectivesResponse } from '@beltwork/contracts'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StationContext, type StationContextValue } from '../station/stationContext'
import { buildObjectivesResponse } from '../../test/fixtures/objectiveResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { fetchObjectives } from './api'
import { currentGuide } from './objectivesModel'
import { useObjectives } from './useObjectives'

vi.mock('./api', () => ({ fetchObjectives: vi.fn() }))

const fetchObjectivesMock = vi.mocked(fetchObjectives)

const LOADED_STATION: Partial<StationContextValue> = {
  playerStation: {
    id: 'st-1',
    x: 0,
    y: 0,
    course: null,
    tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
  },
}

/**
 * At a refresh revision that `moveTo` can move. The station has its first snapshot unless `station`
 * says otherwise.
 */
function renderAtRevision(
  revision: number,
  station: Partial<StationContextValue> = LOADED_STATION,
) {
  let current = revision
  let currentStation = station
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StationContext.Provider
      value={buildStationContextValue({ ...currentStation, snapshotRefreshRevision: current })}
    >
      {children}
    </StationContext.Provider>
  )
  const rendered = renderHook(
    () => {
      const response = useObjectives(vi.fn())
      return response && currentGuide(response)
    },
    { wrapper },
  )
  return {
    ...rendered,
    moveTo(next: number) {
      current = next
      rendered.rerender()
    },
    setStation(next: Partial<StationContextValue>) {
      currentStation = next
      rendered.rerender()
    },
  }
}

describe('useObjectives', () => {
  beforeEach(() => {
    fetchObjectivesMock.mockReset()
  })

  it('is null until the first load, then sums up the objectives', async () => {
    fetchObjectivesMock.mockResolvedValue(buildObjectivesResponse(['send_rig']))
    const { result } = renderAtRevision(0)

    expect(result.current).toBeNull()
    await waitFor(() => expect(result.current?.doneCount).toBe(1))
    expect(result.current?.next?.id).toBe('build_radiators')
  })

  it('waits for the first station snapshot, whose request settles the station', async () => {
    fetchObjectivesMock.mockResolvedValue(buildObjectivesResponse(['send_rig']))
    const hook = renderAtRevision(0, {})
    await Promise.resolve()
    expect(fetchObjectivesMock).not.toHaveBeenCalled()

    hook.setStation(LOADED_STATION)

    await waitFor(() => expect(hook.result.current?.doneCount).toBe(1))
    expect(fetchObjectivesMock).toHaveBeenCalledTimes(1)
  })

  it('loads when the first station snapshot failed', async () => {
    fetchObjectivesMock.mockResolvedValue(buildObjectivesResponse())
    const hook = renderAtRevision(0, { inventoryError: 'unavailable' })

    await waitFor(() => expect(hook.result.current?.doneCount).toBe(0))
  })

  it('loads again after a refresh of the station snapshots', async () => {
    fetchObjectivesMock.mockResolvedValueOnce(buildObjectivesResponse())
    const hook = renderAtRevision(0)
    await waitFor(() => expect(hook.result.current?.doneCount).toBe(0))

    fetchObjectivesMock.mockResolvedValueOnce(buildObjectivesResponse(['send_rig']))
    hook.moveTo(1)

    await waitFor(() => expect(hook.result.current?.doneCount).toBe(1))
    expect(fetchObjectivesMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the last list when a load fails', async () => {
    fetchObjectivesMock.mockResolvedValueOnce(buildObjectivesResponse(['send_rig']))
    const hook = renderAtRevision(0)
    await waitFor(() => expect(hook.result.current?.doneCount).toBe(1))

    fetchObjectivesMock.mockRejectedValueOnce(new Error('offline'))
    hook.moveTo(1)

    await waitFor(() => expect(fetchObjectivesMock).toHaveBeenCalledTimes(2))
    expect(hook.result.current?.doneCount).toBe(1)
  })

  it('drops a response that arrives after a newer request started', async () => {
    let resolveFirst: (response: ObjectivesResponse) => void = () => {}
    fetchObjectivesMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    const hook = renderAtRevision(0)
    fetchObjectivesMock.mockResolvedValueOnce(buildObjectivesResponse(['send_rig']))
    hook.moveTo(1)
    await waitFor(() => expect(hook.result.current?.doneCount).toBe(1))

    resolveFirst(buildObjectivesResponse())
    await Promise.resolve()
    expect(hook.result.current?.doneCount).toBe(1)
  })
})
