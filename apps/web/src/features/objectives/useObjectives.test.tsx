import type { ObjectivesResponse } from '@beltwork/contracts'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StationContext } from '../station/stationContext'
import { buildObjectivesResponse } from '../../test/fixtures/objectiveResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { fetchObjectives } from './api'
import { useObjectives } from './useObjectives'

vi.mock('./api', () => ({ fetchObjectives: vi.fn() }))

const fetchObjectivesMock = vi.mocked(fetchObjectives)

/** Renders the hook in a station context at a refresh revision that `rerender` can move. */
function renderAtRevision(revision: number) {
  let current = revision
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StationContext.Provider value={buildStationContextValue({ snapshotRefreshRevision: current })}>
      {children}
    </StationContext.Provider>
  )
  const rendered = renderHook(() => useObjectives(), { wrapper })
  return {
    ...rendered,
    moveTo(next: number) {
      current = next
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
