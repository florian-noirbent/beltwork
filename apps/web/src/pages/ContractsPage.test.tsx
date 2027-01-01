import { apiRoutes } from '@beltwork/contracts'
import { meetCycler } from '@beltwork/domain'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../features/station/stationContext'
import { WalletContext } from '../features/wallet/walletContext'
import { expectNoAxeViolations } from '../test/axe'
import { fixtureId, requestErrorResponse, routeResponse } from '../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  MARS_CONTRACT_ID,
  buildContract,
  buildContractsResponse,
  buildLeaderboardEntry,
  buildMoonContract,
  fixtureLastDeliveryAt,
} from '../test/fixtures/contractResponses'
import { stubMarketApi } from '../test/fixtures/marketApi'
import { buildDeliveryTrip } from '../test/fixtures/marketResponses'
import { buildStationContextValue } from '../test/fixtures/stationContext'
import { buildBuildingRow } from '../test/fixtures/stationRows'
import { buildWalletContextValue } from '../test/fixtures/walletContext'
import { ContractsPage } from './ContractsPage'
import { formatDurationMs } from './market/marketFormat'

/** For a station with a Trade Dock at a level. */
function renderContracts(tradeDockLevel = 5) {
  const station = buildStationContextValue({
    inventory: [{ resourceKey: 'metal_plates', amount: 300 }],
    buildings: [buildBuildingRow({ building_type: 'trade_dock', level: tradeDockLevel })],
  })
  return render(
    <MemoryRouter initialEntries={['/contracts']}>
      <StationContext.Provider value={station}>
        <WalletContext.Provider value={buildWalletContextValue()}>
          <CatalogTestProvider>
            <ContractsPage />
          </CatalogTestProvider>
        </WalletContext.Provider>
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

async function findForm() {
  const form = await screen.findByRole('form', { name: 'Deliver Metal Plates' })
  // The freighters load with the market.
  await within(form).findByRole('button', { name: /^Max [1-9]/ })
  return form
}

async function fillQuantity(quantity: number) {
  const form = await findForm()
  fireEvent.change(within(form).getByRole('spinbutton', { name: 'Units of Metal Plates' }), {
    target: { value: String(quantity) },
  })
  return form
}

describe('ContractsPage', () => {
  it('shows a loading state, then the reputation counters and the contract with its form', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    const { container } = renderContracts()

    expect(screen.getByRole('status')).toHaveTextContent('Loading the contract...')
    const plates = await findContract('Metal Plates')
    await findForm()
    await expectNoAxeViolations(container)

    const reputation = screen.getByRole('region', { name: 'Reputation' })
    expect(reputation).toHaveTextContent('Mars reputation1,240')
    expect(reputation).toHaveTextContent('Moon reputation310')
    expect(reputation).toHaveTextContent('Belt reputation0')
    expect(plates).toHaveTextContent('for Mars')
    expect(plates).toHaveTextContent('3,000 crper unit')
    expect(plates).toHaveTextContent('40 / 800 units')
    expect(
      within(plates).getByRole('progressbar', { name: 'Progress of Metal Plates' }),
    ).toHaveAttribute('aria-valuenow', '5')
    expect(plates).toHaveTextContent(
      `Closes in ${formatDurationMs(FIXTURE_WEEK.closesAt - FIXTURE_WEDNESDAY_NOON)}`,
    )
    expect(plates).toHaveTextContent('The top player gets +50% reputation')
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
    renderContracts()

    expect(await screen.findByRole('alert')).toHaveTextContent('The contract could not be loaded.')
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await findContract('Metal Plates')).toBeInTheDocument()
  })

  it('says so when the week has no contract', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({ listContracts: contractsWith({ contracts: [] }) })
    renderContracts()

    expect(await screen.findByText('No contract this week.')).toBeInTheDocument()
  })

  it('shows a card for each contract of an older week with two, and no form on a filled one', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        contracts: [
          buildContract(),
          buildMoonContract({ committed_units: 500, filled_at: '2027-01-05T08:00:00.000Z' }),
        ],
      }),
    })
    renderContracts()

    await findForm()
    const cells = screen.getByRole('article', { name: 'Contract for Coolant Cells' })
    expect(cells).toHaveTextContent('Filled')
    expect(within(cells).queryByRole('form')).not.toBeInTheDocument()
  })

  it("marks the player's own row on the short board, adds it when it is below, and links to all", async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        contracts: [
          buildContract({
            contribution: {
              rank: 7,
              units: 3,
              reached_at: '2027-01-05T11:00:00.000Z',
              reputation_bonus: 0,
            },
            total_contributors: 7,
            reputation_bonus_places: 2,
            leaderboard_top: [1, 2, 3, 4, 5].map((rank) =>
              buildLeaderboardEntry({
                rank,
                player_id: fixtureId(950 + rank),
                display_name: `Rival ${rank}`,
                units: 10 - rank,
              }),
            ),
          }),
        ],
      }),
    })
    renderContracts()

    const plates = await findContract('Metal Plates')
    expect(plates).toHaveTextContent('You: 3')
    const board = within(plates).getByRole('region', { name: 'Leaderboard of Metal Plates' })
    expect(board).toHaveTextContent('The top 2 get +50% reputation')
    const rows = within(board).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '#1Rival 19',
      '#2Rival 28',
      '#3Rival 37',
      '#4Rival 46',
      '#5Rival 55',
      '#7You3',
    ])
    expect(rows[5]).toHaveAttribute('aria-current', 'true')
    expect(within(board).getByRole('link', { name: 'All 7 players' })).toHaveAttribute(
      'href',
      '/leaderboard?view=contracts',
    )
  })

  it('names the level that opens deliveries below the gate, and offers none', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({
        delivery_gate: { min_trade_dock_level: 5, trade_dock_level: 4, station_may_deliver: false },
      }),
    })
    renderContracts(4)

    expect(
      await screen.findByText('Deliveries need a Trade Dock at level 5 (yours: 4).'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
  })

  it('shows how far the cycler is, and moves it with the clock without a request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEEK.opensAt)
    const api = stubMarketApi()
    renderContracts()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const awayAt = (atMs: number) => {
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
      return `Cycler: ${formatDurationMs(result.meeting.outboundMs)} away`
    }

    const delivery = screen.getByRole('region', { name: 'Send a delivery' })
    expect(delivery).toHaveTextContent(awayAt(FIXTURE_WEEK.opensAt))
    const requests = api.requests.length

    const later = FIXTURE_WEEK.opensAt + 86_400_000
    vi.setSystemTime(later - 1_000)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })

    expect(delivery).toHaveTextContent(awayAt(later))
    expect(api.requests).toHaveLength(requests)
  })
})

describe('ContractsPage, the delivery', () => {
  it('shows what a delivery earns and sends it in one step, then counts the new reputation', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    let mars = 1_240
    const api = stubMarketApi({
      // The trip takes the only freighter.
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 200, {
          trips: mars === 1_240 ? [] : [buildDeliveryTrip()],
        }),
      listContracts: () =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          buildContractsResponse({ reputation: { belt: 0, mars, moon: 310 } }),
        ),
      commitTrip: () => {
        mars += 30_000
        return routeResponse(apiRoutes.trade.commitTrip, 200, {
          trip: buildDeliveryTrip(),
          wallet: { balance_credits: 5_000, in_transit_credits: 30_000 },
        })
      },
    })
    renderContracts()
    const form = await fillQuantity(10)
    expect(form).toHaveTextContent('+30,000 cr and as much reputation')

    fireEvent.click(within(form).getByRole('button', { name: 'Send delivery' }))

    expect(await within(form).findByText(/^Sent: 30,000 cr at /)).toBeInTheDocument()
    const commit = api.requestsTo('commitTrip')[0]
    expect(commit?.body).toEqual({
      destination: 'cycler',
      lines: [{ side: 'deliver', contract_id: MARS_CONTRACT_ID, quantity: 10 }],
    })
    expect(commit?.headers.get('idempotency-key')).toEqual(expect.any(String))
    expect(await screen.findByText('31,240')).toBeInTheDocument()
    expect(api.requestsTo('listTrips')).toHaveLength(2)
    expect(form).toHaveTextContent('Sent: 30,000 cr at ')
    fireEvent.change(within(form).getByRole('spinbutton'), { target: { value: '5' } })
    expect(form).toHaveTextContent('Every freighter is away.')
  })

  it('fills in the most that the storage, the freighter and the contract allow', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: contractsWith({ contracts: [buildContract({ committed_units: 775 })] }),
    })
    renderContracts()
    const form = await findForm()

    fireEvent.click(within(form).getByRole('button', { name: 'Max 25' }))

    expect(within(form).getByRole('spinbutton')).toHaveValue(25)
    fireEvent.change(within(form).getByRole('spinbutton'), { target: { value: '26' } })
    expect(form).toHaveTextContent('The contract takes 25 more.')
    expect(within(form).getByRole('button', { name: 'Send delivery' })).toBeDisabled()
  })

  it('refuses more than the station holds', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    renderContracts()
    const form = await fillQuantity(301)

    expect(form).toHaveTextContent('You have 300.')
    expect(within(form).getByRole('button', { name: 'Send delivery' })).toBeDisabled()
  })

  it('offers what still fits on contract_demand_limit', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, {
          error: 'contract_demand_limit',
          details: [
            {
              message: 'the contract can take 4 more units',
              path: ['lines', 0],
              contract_id: MARS_CONTRACT_ID,
              quantity: 10,
              max_quantity: 4,
            },
          ],
        }),
    })
    renderContracts()
    const form = await fillQuantity(10)
    fireEvent.click(within(form).getByRole('button', { name: 'Send delivery' }))

    expect(await within(form).findByText('The contract takes 4 more.')).toBeInTheDocument()
    fireEvent.click(within(form).getByRole('button', { name: 'Max 4' }))
    expect(within(form).getByRole('spinbutton')).toHaveValue(4)
    expect(within(form).getByRole('button', { name: 'Max 4' })).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Send delivery' })).toBeEnabled()
  })

  it('says that the cycler is out of reach on cycler_out_of_reach', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, {
          error: 'cycler_out_of_reach',
          details: [
            {
              message: 'too late',
              last_delivery_at: '2027-01-06T11:00:00.000Z',
              closes_at: '2027-01-11T00:00:00.000Z',
            },
          ],
        }),
    })
    renderContracts()
    const form = await fillQuantity(10)
    fireEvent.click(within(form).getByRole('button', { name: 'Send delivery' }))

    expect(await within(form).findByText(/^The cycler is out of reach since /)).toBeVisible()
  })

  it("sends nothing after the station's last instant", async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi()
    renderContracts()
    const form = await fillQuantity(10)

    expect(screen.getByText('The cycler is out of reach until next week.')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Send delivery' })).toBeDisabled()
  })
})
