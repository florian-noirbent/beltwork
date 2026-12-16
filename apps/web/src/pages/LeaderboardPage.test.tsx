import { apiRoutes, type NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { requestErrorResponse, routeResponse } from '../test/fixtures/apiResponses'
import { LeaderboardPage } from './LeaderboardPage'
import { expectNoAxeViolations } from '../test/axe'

const route = apiRoutes.leaderboard.getLeaderboard

const own = {
  rank: 2,
  display_name: 'Pilot Bea',
  net_worth_credits: 52_000,
  credits: 20_000,
  inventory_credits: 12_000,
  freighter_cargo_credits: 5_000,
  buildings_credits: 15_000,
}

function board(overrides: Partial<NetWorthLeaderboardResponse> = {}): NetWorthLeaderboardResponse {
  return {
    computed_at: '2026-03-11T18:00:00.000Z',
    player_count: 3,
    entries: [
      { rank: 1, display_name: 'Pilot Ada', net_worth_credits: 90_000, is_own: false },
      { rank: 2, display_name: 'Pilot Bea', net_worth_credits: 52_000, is_own: true },
      { rank: 2, display_name: 'Pilot Cal', net_worth_credits: 52_000, is_own: false },
    ],
    own,
    ...overrides,
  }
}

describe('LeaderboardPage', () => {
  it("shows the ranking with the player's row marked, and the parts of their net worth", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(routeResponse(route, 200, board()))

    const { container } = render(<LeaderboardPage />)

    const ranking = await screen.findByRole('list', { name: /net worth ranking/i })
    await expectNoAxeViolations(container)
    const rows = within(ranking).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Pilot Ada90,000 cr',
      '#2Pilot Bea (you)52,000 cr',
      '#2Pilot Cal52,000 cr',
    ])
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText(/3 commanders/i)).toBeInTheDocument()

    const breakdown = screen.getByRole('region', { name: /your net worth/i })
    expect(within(breakdown).getByText(/rank #2 with 52,000 cr/i)).toBeInTheDocument()
    expect(within(breakdown).getByText('Goods on freighters').nextSibling).toHaveTextContent(
      '5,000 cr',
    )
  })

  it("adds the player's row below the top when it is not in it", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        route,
        200,
        board({
          player_count: 80,
          entries: [
            { rank: 1, display_name: 'Pilot Ada', net_worth_credits: 90_000, is_own: false },
          ],
          own: { ...own, rank: 77 },
        }),
      ),
    )

    render(<LeaderboardPage />)

    const ranking = await screen.findByRole('list', { name: /net worth ranking/i })
    const rows = within(ranking).getAllByRole('listitem')
    expect(rows.at(-1)).toHaveTextContent('#77Pilot Bea (you)52,000 cr')
  })

  it('shows an empty board, and no breakdown for a player who is not on it yet', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(route, 200, board({ player_count: 0, entries: [], own: null })),
    )

    render(<LeaderboardPage />)

    expect(await screen.findByText(/no station is on the board yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /your net worth/i })).not.toBeInTheDocument()
  })

  it('shows the loading state, then an error that a refresh recovers from', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(routeResponse(route, 200, board()))

    const { container } = render(<LeaderboardPage />)

    expect(screen.getByRole('status')).toHaveTextContent(/loading the board/i)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i)
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    expect(await screen.findByRole('list', { name: /net worth ranking/i })).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://localhost:3000/v1/leaderboard')
  })
})
