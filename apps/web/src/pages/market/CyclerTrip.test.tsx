import { apiRoutes } from '@beltwork/contracts'
import { meetCycler } from '@beltwork/domain'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../features/station/stationContext'
import { WalletContext } from '../../features/wallet/walletContext'
import { routeResponse } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  MARS_CONTRACT_ID,
  buildContractsResponse,
  buildDeliveryQuoteResponse,
  fixtureLastDeliveryAt,
} from '../../test/fixtures/contractResponses'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildDeliveryTrip } from '../../test/fixtures/marketResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildBuildingRow, buildStationStatusRow } from '../../test/fixtures/stationRows'
import { buildWalletContextValue } from '../../test/fixtures/walletContext'
import { MarketPage } from '../MarketPage'
import { formatClockTime } from './marketFormat'

/**
 * The trip to the Aldrin Cycler of the market page (`/market?destination=cycler`, roadmap item
 * P7-10): delivery lines only, the fixed reward, the meeting and return times, and the delivery
 * refusals.
 */

const CYCLER_PATH = `/market?destination=cycler&contract=${MARS_CONTRACT_ID}`

function renderMarket(path = CYCLER_PATH, tradeDockLevel = 5) {
  const station = buildStationContextValue({
    inventory: [
      { resourceKey: 'metal_plates', amount: 300 },
      { resourceKey: 'water', amount: 200 },
    ],
    stationStatus: buildStationStatusRow(),
    buildings: [buildBuildingRow({ building_type: 'trade_dock', level: tradeDockLevel })],
  })
  render(
    <MemoryRouter initialEntries={[path]}>
      <StationContext.Provider value={station}>
        <WalletContext.Provider value={buildWalletContextValue()}>
          <CatalogTestProvider>
            <MarketPage />
          </CatalogTestProvider>
        </WalletContext.Provider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
  return { station }
}

/** Fakes the clock only, so that the page's requests and Testing Library's waits run. */
function setClock(atMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(atMs)
}

const PLATES_LINE = 'Delivery of Metal Plates for Ares Freight Depot'
const PLATES_QUANTITY = 'Quantity of Metal Plates for Ares Freight Depot'

/** The meeting of a trip from the fixture station that leaves at an instant. */
function meetingAt(atMs: number) {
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
  return result.meeting
}

function platesQuote(quantity: number) {
  return routeResponse(
    apiRoutes.contract.createQuote,
    200,
    buildDeliveryQuoteResponse(FIXTURE_WEDNESDAY_NOON, [
      {
        contractId: MARS_CONTRACT_ID,
        resourceId: 'metal_plates',
        quantity,
        rewardPerUnit: 3_000,
        maxQuantity: 760,
      },
    ]),
  )
}

async function fillPlates(quantity: number) {
  const line = await screen.findByRole('listitem', { name: PLATES_LINE })
  fireEvent.change(within(line).getByRole('spinbutton', { name: PLATES_QUANTITY }), {
    target: { value: String(quantity) },
  })
  return line
}

describe('MarketPage, trip to the Aldrin Cycler', () => {
  it('opens with a delivery line for the contract of the link, and no trade line', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    renderMarket()

    const trip = await screen.findByRole('region', { name: 'Trip' })
    expect(trip).toHaveTextContent('Trip to the Aldrin Cycler')
    expect(await within(trip).findByRole('listitem', { name: PLATES_LINE })).toBeInTheDocument()
    // Contracts of both issuers can be added; no sale or purchase can.
    expect(within(trip).getByRole('button', { name: 'Deliver Metal Plates' })).toBeDisabled()
    expect(within(trip).getByRole('button', { name: 'Deliver Coolant Cells' })).toBeEnabled()
    expect(within(trip).queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /^Market of / })).not.toBeInTheDocument()
    for (const hub of within(screen.getByRole('region', { name: 'Hubs' })).getAllByRole('button')) {
      expect(hub).toHaveAttribute('aria-pressed', 'false')
    }
  })

  it('shows the fixed reward and the times of the quote route for the clock, and commits to the cycler', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi({
      createDeliveryQuote: () => platesQuote(10),
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 200, {
          trip: buildDeliveryTrip(),
          wallet: { balance_credits: 5_000, in_transit_credits: 30_000 },
        }),
    })
    renderMarket()
    await fillPlates(10)

    const meeting = meetingAt(FIXTURE_WEDNESDAY_NOON)
    const builder = screen.getByRole('region', { name: 'Delivery builder' })
    expect(builder).toHaveTextContent('Reward (fixed)30,000 cr')
    expect(builder).toHaveTextContent(`Meets the cycler${formatClockTime(meeting.arriveAt)}`)
    expect(builder).toHaveTextContent(`Back home${formatClockTime(meeting.returnAt)}`)
    expect(within(builder).getByRole('progressbar', { name: 'Cargo' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    )

    fireEvent.click(within(builder).getByRole('button', { name: 'Review delivery' }))
    const confirm = await screen.findByRole('region', { name: 'Confirm delivery' })
    // The quote route gives the times the page estimated for the same clock time.
    expect(confirm).toHaveTextContent(`Meets the cycler${formatClockTime(meeting.arriveAt)}`)
    expect(confirm).toHaveTextContent(`Back home${formatClockTime(meeting.returnAt)}`)
    expect(api.requestsTo('createDeliveryQuote')[0]?.body).toEqual({
      lines: [{ contract_id: MARS_CONTRACT_ID, quantity: 10 }],
    })

    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm delivery' }))
    expect(await screen.findByRole('region', { name: 'Delivery sent' })).toHaveTextContent(
      'Delivery sent: it counts for the contracts now.',
    )
    const commit = api.requestsTo('commitTrip')[0]
    expect(commit?.body).toEqual({
      destination: 'cycler',
      lines: [{ side: 'deliver', contract_id: MARS_CONTRACT_ID, quantity: 10 }],
    })
    expect(commit?.headers.get('idempotency-key')).toEqual(expect.any(String))

    // The contracts load at the opening, after the player's delivery and when they start another.
    await vi.waitFor(() => expect(api.requestsTo('listContracts')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'New trip' }))
    await vi.waitFor(() => expect(api.requestsTo('listContracts')).toHaveLength(3))
  })

  it('offers the largest quantity that fits on contract_demand_limit', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      createDeliveryQuote: () => platesQuote(10),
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
    renderMarket()
    await fillPlates(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review delivery' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delivery' }))

    const line = await screen.findByRole('listitem', { name: PLATES_LINE })
    expect(await within(line).findByRole('alert')).toHaveTextContent(
      'The contract can take at most 4 more.',
    )
    fireEvent.click(within(line).getByRole('button', { name: 'Use 4' }))
    expect(within(line).getByRole('spinbutton', { name: PLATES_QUANTITY })).toHaveValue(4)
    expect(within(line).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says that the cycler leaves before the freighter can reach it on cycler_out_of_reach', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      createDeliveryQuote: () =>
        routeResponse(apiRoutes.contract.createQuote, 409, {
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
    renderMarket()
    await fillPlates(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review delivery' }))

    const builder = await screen.findByRole('region', { name: 'Delivery builder' })
    expect(
      await within(builder).findByText(/The cycler leaves the map before a freighter/),
    ).toBeVisible()
    expect(within(builder).getByRole('button', { name: 'Review delivery' })).toBeDisabled()
  })

  it("offers no review after the station's last instant", async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi()
    renderMarket()
    await fillPlates(10)

    const builder = screen.getByRole('region', { name: 'Delivery builder' })
    expect(builder).toHaveTextContent(
      'The cycler leaves the map before a freighter that leaves now can reach it.',
    )
    expect(within(builder).getByRole('button', { name: 'Review delivery' })).toBeDisabled()
  })

  it('names the level that opens contracts and offers no delivery below the gate', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: () =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          buildContractsResponse({
            delivery_gate: {
              min_trade_dock_level: 5,
              trade_dock_level: 4,
              station_may_deliver: false,
            },
          }),
        ),
    })
    renderMarket(CYCLER_PATH, 4)

    expect(
      await screen.findByText(/Contracts open with a Trade Dock at level 5\. Yours is at level 4/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Delivery builder' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Deliver / })).not.toBeInTheDocument()
  })

  it('leaves the cycler for a hub chosen in the list, whose trip builder offers no delivery line', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi()
    renderMarket()
    await screen.findByRole('listitem', { name: PLATES_LINE })

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Hubs' })).getByRole('button', {
        name: /Ares Freight Depot/,
      }),
    )

    const market = await screen.findByRole('region', { name: 'Market of Ares Freight Depot' })
    expect(market).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: PLATES_LINE })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Deliver / })).not.toBeInTheDocument()
    expect(api.requestsTo('createDeliveryQuote')).toHaveLength(0)
  })
})
