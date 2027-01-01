import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RewardCards } from '../../components/effects/RewardCards'
import { PopupQueueProvider } from '../../components/popup/PopupQueueProvider'
import { MilestoneScenes } from '../../components/station/MilestoneScenes'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { buildObjectivesResponse, FIRST_SESSION_IDS } from '../../test/fixtures/objectiveResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { expectNoAxeViolations } from '../../test/axe'
import { AuthSessionContext } from '../auth/authSessionContext'
import { StationContext } from '../station/stationContext'
import { fetchObjectives } from './api'
import { forgetSeenGoalsInMemory } from './seenGoals'
import { StationGuideProvider } from './StationGuideProvider'
import { useStationGuide } from './useStationGuide'

vi.mock('./api', () => ({ fetchObjectives: vi.fn() }))

const session = buildAuthSession()

function ContractsMark() {
  return useStationGuide().areContractsNew ? <p>Contracts are new</p> : null
}

/** The shell at a refresh of the station, with these goals done. */
function shell(revision: number, path = '/station') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <AuthSessionContext.Provider value={session}>
        <StationContext.Provider
          value={buildStationContextValue({
            playerStation: {
              id: 'st-1',
              x: 0,
              y: 0,
              course: null,
              tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
            },
            snapshotRefreshRevision: revision,
          })}
        >
          <PopupQueueProvider>
            <StationGuideProvider>
              <RewardCards />
              <MilestoneScenes />
              <ContractsMark />
            </StationGuideProvider>
          </PopupQueueProvider>
        </StationContext.Provider>
      </AuthSessionContext.Provider>
    </MemoryRouter>
  )
}
const answer = (doneIds: readonly string[]) =>
  vi.mocked(fetchObjectives).mockResolvedValue(buildObjectivesResponse(doneIds))
const loaded = async (times: number) => {
  await waitFor(() => expect(fetchObjectives).toHaveBeenCalledTimes(times))
  await act(() => Promise.resolve())
}

describe('StationGuideProvider', () => {
  beforeEach(() => {
    localStorage.clear()
    forgetSeenGoalsInMemory()
    vi.mocked(fetchObjectives).mockReset()
  })
  afterEach(() => localStorage.clear())

  it('tells nothing to a player that this browser does not know yet', async () => {
    answer(['send_rig'])
    render(shell(0))
    await loaded(1)

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows a card for a goal reached, which the player can close', async () => {
    answer([])
    const { rerender } = render(shell(0))
    await loaded(1)

    answer(['send_rig'])
    rerender(shell(1))

    expect(await screen.findByText('Goal reached')).toBeInTheDocument()
    const card = screen.getByRole('status')
    expect(card).toHaveTextContent('1 of 3')
    expect(card).toHaveTextContent('Send a mining rig')
    expect(card).toHaveTextContent('Next: Build Radiators')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(card).toBeEmptyDOMElement()
  })

  it('tells of a goal reached while the page was closed, once', async () => {
    answer([])
    const { unmount } = render(shell(0))
    await loaded(1)
    unmount()

    answer(['send_rig', 'build_radiators'])
    const second = render(shell(0))
    expect(await screen.findByText('2 goals reached')).toBeInTheDocument()
    second.unmount()

    render(shell(0))
    await loaded(3)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('waits for a player who looks at another tab', async () => {
    answer([])
    const { rerender } = render(shell(0))
    await loaded(1)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))

    answer(['send_rig'])
    rerender(shell(1))
    await loaded(2)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()

    visibility.mockRestore()
    fireEvent(document, new Event('visibilitychange'))
    expect(await screen.findByText('Goal reached')).toBeInTheDocument()
  })

  it('ends the first session with the list that comes next', async () => {
    answer(FIRST_SESSION_IDS.slice(0, 2))
    const { rerender } = render(shell(0))
    await loaded(1)

    answer(FIRST_SESSION_IDS)
    rerender(shell(1))

    const scene = await screen.findByRole('dialog', { name: 'First session complete' })
    expect(scene).toHaveTextContent('3 of 3 goals')
    expect(screen.getByRole('region', { name: 'Next: Unlock contracts' })).toHaveTextContent(
      'Build an Assembler',
    )
    await expectNoAxeViolations(scene)
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('marks the contracts as new until the player opens their page', async () => {
    answer([...FIRST_SESSION_IDS, 'build_assembler'])
    const { rerender, unmount } = render(shell(0))
    await loaded(1)

    answer([...FIRST_SESSION_IDS, 'build_assembler', 'open_contracts'])
    rerender(shell(1))
    await screen.findByRole('dialog', { name: 'Contracts unlocked' })
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(screen.getByText('Contracts are new')).toBeInTheDocument()
    unmount()

    const visit = render(shell(0, '/contracts'))
    expect(screen.queryByText('Contracts are new')).not.toBeInTheDocument()
    visit.unmount()

    render(shell(0))
    expect(screen.queryByText('Contracts are new')).not.toBeInTheDocument()
  })
})
