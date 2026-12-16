import { apiRoutes } from '@beltwork/contracts'
import { cyclerPosition, meetCycler } from '@beltwork/domain'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { placeCycler } from '../../../features/station/mapElements'
import { StationContext } from '../../../features/station/stationContext'
import { requestErrorResponse, routeResponse } from '../../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  MARS_CONTRACT_ID,
  MOON_CONTRACT_ID,
  buildContractsResponse,
  buildMoonContract,
  fixtureLastDeliveryAt,
} from '../../../test/fixtures/contractResponses'
import { stubMarketApi } from '../../../test/fixtures/marketApi'
import { buildStationContextValue } from '../../../test/fixtures/stationContext'
import { buildBuildingRow } from '../../../test/fixtures/stationRows'
import type { MapCycler, PlacedMapCycler } from '../../../types/app'
import { formatDayTime, formatDurationMs, formatUnits } from '../../market/marketFormat'
import { CyclerPanel } from './CyclerPanel'

/** The cycler of the map in the fixture week, on the fixture path. */
const CYCLER: MapCycler = {
  id: buildContractsResponse().week.id,
  opensAtMs: FIXTURE_WEEK.opensAt,
  closesAtMs: FIXTURE_WEEK.closesAt,
  path: FIXTURE_CYCLER_PATH,
}

/** Fakes the clock only, so that the panel's requests and Testing Library's waits run. */
function setClock(atMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(atMs)
}

function placedAt(atMs: number): PlacedMapCycler {
  const placed = placeCycler(CYCLER, atMs)
  if (placed === null) {
    throw new Error('the cycler is on the map during its week')
  }
  return placed
}

/** Shows the address the router is at, so a test can follow a link. */
function MarketLocation() {
  const location = useLocation()
  return <p>Market page at {`${location.pathname}${location.search}`}</p>
}

/**
 * Renders the panel for a station whose snapshot has a Trade Dock at a level, or none at level 0.
 */
function renderPanel(tradeDockLevel: number, atMs = FIXTURE_WEDNESDAY_NOON) {
  const station = buildStationContextValue({
    buildings:
      tradeDockLevel === 0
        ? []
        : [buildBuildingRow({ building_type: 'trade_dock', level: tradeDockLevel })],
  })
  render(
    <MemoryRouter initialEntries={['/map']}>
      <StationContext.Provider value={station}>
        <CatalogTestProvider>
          <Routes>
            <Route path="/map" element={<CyclerPanel cycler={placedAt(atMs)} />} />
            <Route path="/market" element={<MarketLocation />} />
          </Routes>
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
}

/** `GET /v1/contracts` with a gate the API reports for the station's stored Trade Dock level. */
function contractsAtLevel(tradeDockLevel: number) {
  return () =>
    routeResponse(
      apiRoutes.contract.listContracts,
      200,
      buildContractsResponse({
        delivery_gate: {
          min_trade_dock_level: 5,
          trade_dock_level: tradeDockLevel,
          station_may_deliver: tradeDockLevel >= 5,
        },
      }),
    )
}

/** The trip from the fixture station that leaves at an instant, as the panel writes it. */
function tripText(atMs: number): string {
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

describe('CyclerPanel', () => {
  it('shows where the cycler is, the time left in the week, and from the station the distance, the trip now, the nearest pass and the last delivery', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    renderPanel(5)

    expect(screen.getByRole('heading', { name: 'Aldrin Cycler' })).toBeInTheDocument()
    const position = cyclerPosition(FIXTURE_CYCLER_PATH, FIXTURE_WEEK, FIXTURE_WEDNESDAY_NOON)
    expect(
      screen.getByText(`X: ${Math.round(position.x)} | Y: ${Math.round(position.y)}`),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        `Leaves the map ${formatDayTime(FIXTURE_WEEK.closesAt)}, in ${formatDurationMs(FIXTURE_WEEK.closesAt - FIXTURE_WEDNESDAY_NOON)}.`,
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Loading the contracts of the week...')).toBeInTheDocument()

    const distance = Math.round(
      Math.hypot(position.x - FIXTURE_STATION.position.x, position.y - FIXTURE_STATION.position.y),
    )
    expect(await screen.findByText(`${formatUnits(distance)} units`)).toBeInTheDocument()
    expect(screen.getByText(tripText(FIXTURE_WEDNESDAY_NOON))).toBeInTheDocument()
    expect(screen.getByText('Last delivery').nextSibling).toHaveTextContent(
      formatDayTime(fixtureLastDeliveryAt()),
    )
    expect(screen.getByText('Nearest pass')).toBeInTheDocument()
  })

  it('lists the week contracts for a station at the gate, each with a link that opens the trip builder for the cycler', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    renderPanel(5)

    const plates = await screen.findByRole('listitem', { name: 'Metal Plates' })
    expect(plates).toHaveTextContent('for Ares Freight Depot')
    expect(plates).toHaveTextContent('3,000 cr per unit, delivered 40 / 800')
    const coolant = screen.getByRole('listitem', { name: 'Coolant Cells' })
    expect(within(coolant).getByRole('link', { name: 'Deliver' })).toHaveAttribute(
      'href',
      `/market?destination=cycler&contract=${MOON_CONTRACT_ID}`,
    )
    expect(screen.getByRole('link', { name: 'Open the contracts page' })).toHaveAttribute(
      'href',
      '/contracts',
    )

    fireEvent.click(within(plates).getByRole('link', { name: 'Deliver' }))
    expect(
      screen.getByText(`Market page at /market?destination=cycler&contract=${MARS_CONTRACT_ID}`),
    ).toBeInTheDocument()
  })

  it('offers no delivery to a filled contract, nor after the last instant of the station', async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi({
      listContracts: () =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          buildContractsResponse({
            contracts: [buildMoonContract({ committed_units: 500 })],
          }),
        ),
    })
    renderPanel(5, fixtureLastDeliveryAt() + 1)

    const coolant = await screen.findByRole('listitem', { name: 'Coolant Cells' })
    expect(coolant).toHaveTextContent('Filled')
    expect(screen.queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
  })

  it('says a contract is out of reach once a freighter leaving now meets the cycler too late', async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi()
    renderPanel(5, fixtureLastDeliveryAt() + 1)

    const plates = await screen.findByRole('listitem', { name: 'Metal Plates' })
    expect(plates).toHaveTextContent('Out of reach: the cycler leaves before a freighter meets it.')
    expect(within(plates).queryByRole('link', { name: 'Deliver' })).not.toBeInTheDocument()
  })

  it('names the level that opens contracts and lists none below the gate, with the figures still shown', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({ listContracts: contractsAtLevel(2) })
    renderPanel(2)

    expect(
      await screen.findByText('Contracts open with a Trade Dock at level 5. Yours is at level 2.'),
    ).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByText(tripText(FIXTURE_WEDNESDAY_NOON))).toBeInTheDocument()
  })

  it('shows the cycler to a station without a Trade Dock, and says it has none', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({ listContracts: contractsAtLevel(0) })
    renderPanel(0)

    expect(
      await screen.findByText(
        'Contracts open with a Trade Dock at level 5. Your station has no Trade Dock.',
      ),
    ).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.getByText(tripText(FIXTURE_WEDNESDAY_NOON))).toBeInTheDocument()
  })

  it('counts the gate with the Trade Dock of the station snapshot when it is newer than the API', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({ listContracts: contractsAtLevel(4) })
    renderPanel(5)

    expect(await screen.findByRole('listitem', { name: 'Metal Plates' })).toBeInTheDocument()
  })

  it('says the trip figures are unknown without a station', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: () =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          buildContractsResponse({ station: null }),
        ),
    })
    renderPanel(5)

    expect(
      await screen.findByText('Distance and trip time: n/a (you have no station).'),
    ).toBeInTheDocument()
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
    renderPanel(5)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The contracts of the week could not be loaded.',
    )
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('listitem', { name: 'Metal Plates' })).toBeInTheDocument()
  })

  it('moves the time left and the trip now with the clock, without a request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi()
    renderPanel(5)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText(tripText(FIXTURE_WEDNESDAY_NOON))).toBeInTheDocument()
    const requests = api.requests.length

    // One hour later, with the poll stopped by the hidden page.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    const later = FIXTURE_WEDNESDAY_NOON + 3_600_000
    vi.setSystemTime(later - 1_000)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })

    expect(screen.getByText(tripText(later))).toBeInTheDocument()
    expect(
      screen.getByText(
        `Leaves the map ${formatDayTime(FIXTURE_WEEK.closesAt)}, in ${formatDurationMs(FIXTURE_WEEK.closesAt - later)}.`,
      ),
    ).toBeInTheDocument()
    expect(api.requests).toHaveLength(requests)
  })
})
