import { apiRoutes, type NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { fixtureId, requestErrorResponse, routeResponse } from '../test/fixtures/apiResponses'
import { LeaderboardPage } from './LeaderboardPage'
import { expectNoAxeViolations } from '../test/axe'

const route = apiRoutes.leaderboard.getLeaderboard

const own = {
  rank: 2,
  station_id: fixtureId(2),
  display_name: 'Pilot Bea',
  score: 77_000,
  credits: 20_000,
  inventory_credits: 12_000,
  freighter_cargo_credits: 5_000,
  buildings_credits: 15_000,
  reputation: { belt: 1_200, mars: 20_000, moon: 5_000 },
  reputation_score: 25_000,
}

function board(overrides: Partial<NetWorthLeaderboardResponse> = {}): NetWorthLeaderboardResponse {
  return {
    computed_at: '2026-03-11T18:00:00.000Z',
    player_count: 3,
    entries: [
      {
        rank: 1,
        station_id: fixtureId(1),
        display_name: 'Pilot Ada',
        score: 90_000,
        is_own: false,
      },
      {
        rank: 2,
        station_id: fixtureId(2),
        display_name: 'Pilot Bea',
        score: 77_000,
        is_own: true,
      },
      {
        rank: 2,
        station_id: null,
        display_name: 'Pilot Cal',
        score: 77_000,
        is_own: false,
      },
    ],
    own,
    focus: null,
    ...overrides,
  }
}

function renderPage(path = '/leaderboard') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LeaderboardPage />
    </MemoryRouter>,
  )
}

describe('LeaderboardPage', () => {
  it("shows the ranking with the player's row marked, and the parts of their score", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(routeResponse(route, 200, board()))

    const { container } = renderPage()

    const ranking = await screen.findByRole('list', { name: /score ranking/i })
    await expectNoAxeViolations(container)
    const rows = within(ranking).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Pilot Ada90,000',
      '#2Pilot Bea (you)77,000',
      '#2Pilot Cal77,000',
    ])
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText(/3 commanders/i)).toBeInTheDocument()

    const breakdown = screen.getByRole('region', { name: /your score/i })
    expect(within(breakdown).getByText(/rank #2 with/i)).toHaveTextContent('77,000')
    expect(within(breakdown).queryByText(/since your last visit/)).not.toBeInTheDocument()
    expect(breakdown.compareDocumentPosition(ranking)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(breakdown).getByText('Goods on freighters').nextSibling).toHaveTextContent(
      '5,000',
    )
    expect(
      within(breakdown).getByText('Reputation (Mars 20,000, Moon 5,000, Belt 1,200)').nextSibling,
    ).toHaveTextContent('25,000')
  })

  it("adds the player's row below the top when it is not in it", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        route,
        200,
        board({
          player_count: 80,
          entries: [
            {
              rank: 1,
              station_id: fixtureId(1),
              display_name: 'Pilot Ada',
              score: 90_000,
              is_own: false,
            },
          ],
          own: { ...own, rank: 77 },
        }),
      ),
    )

    renderPage()

    const ranking = await screen.findByRole('list', { name: /score ranking/i })
    const rows = within(ranking).getAllByRole('listitem')
    expect(rows.at(-1)).toHaveTextContent('#77Pilot Bea (you)77,000')
  })

  it('links each row to the station on the map, except one that the map hides', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(routeResponse(route, 200, board()))

    renderPage()

    expect(await screen.findByRole('link', { name: /pilot ada/i })).toHaveAttribute(
      'href',
      `/map?station=${fixtureId(1)}`,
    )
    expect(screen.getByText('Pilot Cal')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /pilot cal/i })).not.toBeInTheDocument()
  })

  it('scrolls to the station of the address, and adds its row when it is below the top', async () => {
    const scrollIntoView = vi.fn()
    // jsdom has none.
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const focus = {
      rank: 61,
      station_id: fixtureId(9),
      display_name: 'Pilot Dee',
      score: 900,
      is_own: false,
    }
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(
        routeResponse(
          route,
          200,
          board({ player_count: 80, entries: board().entries.slice(0, 1), focus }),
        ),
      )

    renderPage(`/leaderboard?station=${fixtureId(9)}`)

    const ranking = await screen.findByRole('list', { name: /score ranking/i })
    const rows = within(ranking).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Pilot Ada90,000',
      '#2Pilot Bea (you)77,000',
      '#61Pilot Dee900',
    ])
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(`station=${fixtureId(9)}`)
    expect(scrollIntoView.mock.contexts).toEqual([rows[2]])
  })

  it('shows an empty board, and no breakdown for a player who is not on it yet', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(route, 200, board({ player_count: 0, entries: [], own: null })),
    )

    renderPage()

    expect(await screen.findByText(/no station is on the board yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /your score/i })).not.toBeInTheDocument()
  })

  it('shows the loading state, then an error that a refresh recovers from', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(routeResponse(route, 200, board()))

    const { container } = renderPage()

    expect(screen.getByRole('status')).toHaveTextContent(/loading the board/i)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i)
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    expect(await screen.findByRole('list', { name: /score ranking/i })).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://localhost:3000/v1/leaderboard')
  })

  it('tells how many ranks the player gained since the last visit in this browser', async () => {
    const answer = (rank: number) =>
      vi
        .spyOn(window, 'fetch')
        .mockImplementation(async () => routeResponse(route, 200, board({ own: { ...own, rank } })))
    answer(5)
    const first = renderPage()
    await screen.findByRole('region', { name: /your score/i })
    first.unmount()

    answer(2)
    const second = renderPage()
    expect(await screen.findByText('Up 3 ranks since your last visit')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))
    await screen.findByRole('list', { name: /score ranking/i })
    expect(screen.getByText('Up 3 ranks since your last visit')).toBeInTheDocument()
    second.unmount()

    answer(3)
    renderPage()
    expect(await screen.findByText('Down 1 rank since your last visit')).toBeInTheDocument()
  })
})
