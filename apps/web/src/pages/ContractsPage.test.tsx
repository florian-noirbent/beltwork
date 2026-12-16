import { apiRoutes } from '@beltwork/contracts'
import { meetCycler } from '@beltwork/domain'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../features/station/stationContext'
import { fixtureId, requestErrorResponse, routeResponse } from '../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  MARS_CONTRACT_ID,
  buildContract,
  buildContractLeaderboardResponse,
  buildContractsResponse,
  buildLeaderboardEntry,
  buildMoonContract,
  fixtureLastDeliveryAt,
} from '../test/fixtures/contractResponses'
import { stubMarketApi } from '../test/fixtures/marketApi'
import { buildStationContextValue } from '../test/fixtures/stationContext'
import { buildBuildingRow } from '../test/fixtures/stationRows'
import { ContractsPage } from './ContractsPage'
import { formatDurationMs } from './market/marketFormat'
import { expectNoAxeViolations } from '../test/axe'

/** Renders the page for a station with a Trade Dock at a level. */
function renderContracts(path = '/contracts', tradeDockLevel = 5) {
  const station = buildStationContextValue({
    buildings: [buildBuildingRow({ building_type: 'trade_dock', level: tradeDockLevel })],
  })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StationContext.Provider value={station}>
        <CatalogTestProvider>
          <ContractsPage />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
}

/** Fakes the clock only, so that the page's requests and Testing Library's waits run. */
function setClock(atMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(atMs)
}

function contractsWith(overrides: Parameters<typeof buildContractsResponse>[0]) {
  return () =>
    routeResponse(apiRoutes.contract.listContracts, 200, buildContractsResponse(overrides))
}

async function findContract(name: string) {
  return screen.findByRole('article', { name: `Contract for ${name}` })
}

describe('ContractsPage', () => {
  it('shows a loading state, then the contracts grouped by issuer with their progress and time left', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    const { container } = renderContracts()

    expect(screen.getByRole('status')).toHaveTextContent('Loading the contracts...')
    const mars = await screen.findByRole('region', { name: 'Contracts of Ares Freight Depot' })
    await expectNoAxeViolations(container)
    const moon = screen.getByRole('region', { name: 'Contracts of Tranquility Relay' })

    const plates = within(mars).getByRole('article', { name: 'Contract for Metal Plates' })
    expect(plates).toHaveTextContent('3,000 cr per unit')
    expect(plates).toHaveTextContent('Delivered: 40 / 800 units')
    expect(
      within(plates).getByRole('progressbar', { name: 'Progress of Metal Plates' }),
    ).toHaveAttribute('aria-valuenow', '5')
    expect(plates).toHaveTextContent(
      `Closes in ${formatDurationMs(FIXTURE_WEEK.closesAt - FIXTURE_WEDNESDAY_NOON)}.`,
    )
    expect(plates).toHaveTextContent('You have delivered nothing to this contract.')
    expect(within(moon).getByRole('article', { name: 'Contract for Coolant Cells' })).toBeVisible()
    expect(
      screen.getByText(
        /A delivery counts when the freighter leaves and is paid when it meets the cycler/,
      ),
    ).toBeVisible()
  })

  it('shows the failure, and loads again on retry', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    let failing = true
    stubMarketApi({
      listContracts: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.contract.listContracts, 200, buildContractsResponse()),
    })
    const { container } = renderContracts()

    expect(await screen.findByRole('alert')).toHaveTextContent('The contracts could not be loaded.')
    await expectNoAxeViolations(container)
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await findContract('Metal Plates')).toBeInTheDocument()
  })

  it('says so when the week has no contracts, or the API has no such week', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({ listContracts: contractsWith({ contracts: [] }) })
    renderContracts()

    expect(await screen.findByText('No contracts this week.')).toBeInTheDocument()
  })

  it('says so when the API has no such past week', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: () =>
        routeResponse(apiRoutes.contract.listContracts, 404, { error: 'contract_week_not_found' }),
    })
    renderContracts('/contracts?week=2020-01-06')

    expect(await screen.findByText('No contracts were offered that week.')).toBeInTheDocument()
  })

  it('offers a delivery to an open contract and none to a filled one', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        contracts: [
          buildContract(),
          buildMoonContract({
            committed_units: 500,
            filled_at: '2027-01-05T08:00:00.000Z',
            total_contributors: 1,
            leaderboard_top: [buildLeaderboardEntry({ units: 500 })],
          }),
        ],
      }),
    })
    renderContracts()

    const plates = await findContract('Metal Plates')
    expect(within(plates).getByRole('link', { name: 'Deliver' })).toHaveAttribute(
      'href',
      `/market?destination=cycler&contract=${MARS_CONTRACT_ID}`,
    )
    const cells = screen.getByRole('article', { name: 'Contract for Coolant Cells' })
    expect(cells).toHaveTextContent('Filled')
    expect(within(cells).queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
  })

  it('shows how each contract changed from the week before, in both directions, and that a first one has none', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        contracts: [
          buildContract(),
          buildMoonContract(),
          buildContract({
            id: fixtureId(903),
            resource_id: 'water',
            reward_per_unit_credits: 900,
            demand_units: 1_500,
            previous: { reward_per_unit_credits: 1_000, demand_units: 1_200 },
          }),
        ],
      }),
    })
    renderContracts()

    const plates = await findContract('Metal Plates')
    expect(plates).toHaveTextContent(
      'Reward up from 2,400 cr per unit last week; demand down from 1,000 units.',
    )
    expect(screen.getByRole('article', { name: 'Contract for Water Ice' })).toHaveTextContent(
      'Reward down from 1,000 cr per unit last week; demand up from 1,200 units.',
    )
    expect(screen.getByRole('article', { name: 'Contract for Coolant Cells' })).toHaveTextContent(
      'The first contract of its kind: there is no week before to compare.',
    )
    expect(plates).toHaveTextContent(
      'A contract that is not filled comes back smaller and better paid, one filled early larger and paid less.',
    )
  })

  it("marks the player's own row on the board in the API's order, and adds it after the top when it is below", async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        contracts: [
          buildContract({
            contribution: { rank: 2, units: 40, reached_at: '2027-01-05T11:00:00.000Z' },
            total_contributors: 2,
            // Equal units: the earlier delivery ranks first, as the API orders them.
            leaderboard_top: [
              buildLeaderboardEntry({ rank: 1, display_name: 'Early', units: 40 }),
              buildLeaderboardEntry({
                rank: 2,
                player_id: fixtureId(951),
                display_name: 'Me',
                units: 40,
                reached_at: '2027-01-05T11:00:00.000Z',
                is_own: true,
              }),
            ],
          }),
          buildMoonContract({
            contribution: { rank: 7, units: 3, reached_at: '2027-01-05T11:00:00.000Z' },
            total_contributors: 7,
            leaderboard_top: [buildLeaderboardEntry({ display_name: 'Leader', units: 90 })],
          }),
        ],
      }),
    })
    renderContracts()

    const board = within(await findContract('Metal Plates')).getByRole('region', {
      name: 'Leaderboard of Metal Plates',
    })
    const rows = within(board).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual(['#1Early40 units', '#2Me (you)40 units'])
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
    expect(rows[0]).not.toHaveAttribute('aria-current')

    const cellsBoard = within(
      screen.getByRole('article', { name: 'Contract for Coolant Cells' }),
    ).getByRole('region', { name: 'Leaderboard of Coolant Cells' })
    const cellsRows = within(cellsBoard).getAllByRole('listitem')
    expect(cellsRows.map((row) => row.textContent)).toEqual(['#1Leader90 units', '#7You3 units'])
    expect(cellsRows[1]).toHaveAttribute('aria-current', 'true')
  })

  it("opens the full board of a contract, a page at a time, and marks the row the API says is the player's", async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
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
                  // The contracts feed of the fixture knows no contribution of the player yet: the
                  // mark comes from the board's own row.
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
    renderContracts()

    fireEvent.click(
      within(await findContract('Metal Plates')).getByRole('link', {
        name: 'Full board (1 player)',
      }),
    )
    const board = await screen.findByRole('region', { name: 'Full leaderboard of Metal Plates' })
    expect(await within(board).findByText('#1')).toBeInTheDocument()
    fireEvent.click(within(board).getByRole('button', { name: 'Show more' }))

    expect(await within(board).findByText('Former player')).toBeInTheDocument()
    const rows = within(board).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Rival40 units',
      '#2Former player5 units',
      '#3Me (you)2 units',
    ])
    expect(rows.filter((row) => row.getAttribute('aria-current') === 'true')).toEqual([rows[2]])
    expect(api.requestsTo('getContractLeaderboard')[1]?.url.searchParams.get('cursor')).toBe(
      'page-2',
    )
    expect(within(board).queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })

  it('shows a past week read-only with its final boards, chosen in the selector', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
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
                contracts: [buildContract({ previous: null })],
              }),
        ),
    })
    renderContracts()
    await findContract('Metal Plates')

    fireEvent.change(screen.getByRole('combobox', { name: 'Week' }), {
      target: { value: '2026-12-28' },
    })

    expect(await screen.findByText(/A past week: these are its final boards/)).toBeInTheDocument()
    expect(api.requestsTo('listContracts').at(-1)?.url.searchParams.get('week')).toBe('2026-12-28')
    const plates = screen.getByRole('article', { name: 'Contract for Metal Plates' })
    expect(plates).toHaveTextContent('Closed: the week is over.')
    expect(within(plates).queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Aldrin Cycler' })).not.toBeInTheDocument()
  })

  it('names the level that opens contracts and offers no delivery below the gate', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        delivery_gate: { min_trade_dock_level: 5, trade_dock_level: 4, station_may_deliver: false },
      }),
    })
    renderContracts('/contracts', 4)

    const plates = await findContract('Metal Plates')
    expect(
      screen.getByText(/Contracts open with a Trade Dock at level 5\. Yours is at level 4/),
    ).toBeInTheDocument()
    expect(within(plates).queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
  })

  it("offers no delivery after the station's last instant, and says the cycler is out of reach", async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi()
    renderContracts()

    const plates = await findContract('Metal Plates')
    expect(within(plates).queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
    const cycler = screen.getByRole('region', { name: 'Aldrin Cycler' })
    expect(cycler).toHaveTextContent(
      'A freighter that leaves now cannot reach the cycler before it leaves the map.',
    )
    expect(cycler).toHaveTextContent('passed: the cycler is out of reach')
  })

  it('shows the trip times of the domain for the clock, and moves them with the clock without a request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEEK.opensAt)
    const api = stubMarketApi()
    renderContracts()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const tripAt = (atMs: number) => {
      const result = meetCycler(
        FIXTURE_CYCLER_PATH,
        FIXTURE_WEEK,
        FIXTURE_STATION.position,
        FIXTURE_STATION.speedUnitsPerMin,
        atMs,
      )
      if (!result.ok) {
        throw new Error('expected a meeting')
      }
      return `${formatDurationMs(result.meeting.outboundMs)} out, ${formatDurationMs(result.meeting.returnMs)} back`
    }

    const cycler = screen.getByRole('region', { name: 'Aldrin Cycler' })
    expect(cycler).toHaveTextContent(`A trip now${tripAt(FIXTURE_WEEK.opensAt)}`)
    const requests = api.requests.length

    // Two days later, with the poll stopped by the hidden page: the times move with the clock.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    const later = FIXTURE_WEEK.opensAt + 2 * 86_400_000
    vi.setSystemTime(later - 1_000)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })

    expect(cycler).toHaveTextContent(`A trip now${tripAt(later)}`)
    expect(api.requests).toHaveLength(requests)
  })
})
