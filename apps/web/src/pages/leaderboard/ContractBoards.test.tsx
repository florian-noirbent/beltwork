import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { fixtureId, routeResponse } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_WEDNESDAY_NOON,
  buildContract,
  buildContractLeaderboardResponse,
  buildContractsResponse,
  buildLeaderboardEntry,
} from '../../test/fixtures/contractResponses'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { LeaderboardPage } from '../LeaderboardPage'

function renderPage(path = '/leaderboard?view=contracts') {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXTURE_WEDNESDAY_NOON)
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CatalogTestProvider>
        <LeaderboardPage />
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('LeaderboardPage, the contracts', () => {
  it('shows the whole board of the week, a page at a time', async () => {
    const api = stubMarketApi({
      getContractLeaderboard: ({ url }) =>
        routeResponse(
          apiRoutes.contract.getLeaderboard,
          200,
          url.searchParams.get('cursor') === null
            ? buildContractLeaderboardResponse({ total_contributors: 3, next_cursor: 'page-2' })
            : buildContractLeaderboardResponse({
                total_contributors: 3,
                entries: [
                  buildLeaderboardEntry({ rank: 2, player_id: null, display_name: null, units: 5 }),
                  buildLeaderboardEntry({
                    rank: 3,
                    player_id: fixtureId(951),
                    display_name: 'Me',
                    units: 2,
                    is_own: true,
                  }),
                ],
              }),
        ),
    })
    const { container } = renderPage()

    const board = await screen.findByRole('region', { name: 'Leaderboard of Metal Plates' })
    expect(board).toHaveTextContent('Metal Plates for Mars40 / 800 units')
    fireEvent.click(await within(board).findByRole('button', { name: 'Show more' }))

    expect(await within(board).findByText('Former player')).toBeInTheDocument()
    const rows = within(board).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Rival40',
      '#2Former player5',
      '#3Me (you)2',
    ])
    expect(rows[2]).toHaveAttribute('aria-current', 'true')
    expect(api.requestsTo('getContractLeaderboard')[1]?.url.searchParams.get('cursor')).toBe(
      'page-2',
    )
    expect(within(board).queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('shows the board and the bonuses of a past week chosen in the list', async () => {
    const api = stubMarketApi({
      listContracts: ({ url }) =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          url.searchParams.get('week') === null
            ? buildContractsResponse()
            : buildContractsResponse({
                week: { ...buildContractsResponse().week, current: false },
                station: null,
                contracts: [buildContract({ id: fixtureId(903), committed_units: 800 })],
              }),
        ),
      getContractLeaderboard: () =>
        routeResponse(
          apiRoutes.contract.getLeaderboard,
          200,
          buildContractLeaderboardResponse({
            entries: [buildLeaderboardEntry({ units: 800, reputation_bonus: 200_000 })],
          }),
        ),
    })
    renderPage()
    await screen.findByRole('region', { name: 'Leaderboard of Metal Plates' })

    fireEvent.change(screen.getByRole('combobox', { name: 'Week' }), {
      target: { value: '2026-12-28' },
    })

    const board = await screen.findByText('800 / 800 units · Filled')
    expect(board).toBeInTheDocument()
    expect(await screen.findByText('+200,000 rep')).toBeInTheDocument()
    expect(api.requestsTo('listContracts').at(-1)?.url.searchParams.get('week')).toBe('2026-12-28')
    expect(screen.getAllByRole('option')).toHaveLength(9)
  })

  it('says so when a week had no contract', async () => {
    stubMarketApi({
      listContracts: () =>
        routeResponse(apiRoutes.contract.listContracts, 404, { error: 'contract_week_not_found' }),
    })
    renderPage('/leaderboard?view=contracts&week=2020-01-06')

    expect(await screen.findByText('No contract that week.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Week' })).toHaveValue('2020-01-06')
  })
})
