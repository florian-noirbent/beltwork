import { apiRoutes, type StationProfileResponse } from '@beltwork/contracts'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../../test/axe'
import { fixtureId, requestErrorResponse, routeResponse } from '../../../test/fixtures/apiResponses'
import { StationContext, type StationContextValue } from '../../../features/station/stationContext'
import {
  buildPlayerStation,
  buildStationContextValue,
  buildStationDrift,
} from '../../../test/fixtures/stationContext'
import type { MapPanelContext, MapStation } from '../../../types/app'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildHelpRequest } from '../../../test/fixtures/helpResponses'
import {
  buildMapPanelContext,
  buildMarketFeed,
  buildMarketSnapshot,
} from '../../../test/fixtures/mapPanelContext'
import { stubMarketApi } from '../../../test/fixtures/marketApi'
import { buildHelpTrip } from '../../../test/fixtures/marketResponses'
import { toMarketTrip, type MarketSnapshot } from '../../../features/market/marketModels'
import { StationPanel } from './StationPanel'

const stationId = fixtureId(1)

function answer(overrides: Partial<StationProfileResponse> = {}): Response {
  return routeResponse(apiRoutes.map.getStationProfile, 200, {
    station_id: stationId,
    display_name: 'Pilot Ada',
    portrait: 7,
    standing: { rank: 12, score: 90_000 },
    is_online: true,
    last_seen_at: new Date().toISOString(),
    ...overrides,
  })
}

function renderPanel(
  change: Partial<MapStation> = {},
  context: Partial<StationContextValue> = {},
  panelContext: MapPanelContext = buildMapPanelContext(),
) {
  const station: MapStation = {
    id: stationId,
    name: 'Pilot Ada',
    x: 140,
    y: -25,
    course: null,
    arrivesAtMs: null,
    tier: 1,
    helpRequest: null,
    ...change,
  }
  const panelOf = (shown: MapStation) => (
    <MemoryRouter>
      <StationContext.Provider value={buildStationContextValue(context)}>
        <CatalogTestProvider>
          <StationPanel station={shown} context={panelContext} />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>
  )
  const view = render(panelOf(station))
  return {
    ...view,
    update: (next: Partial<MapStation>) => view.rerender(panelOf({ ...station, ...next })),
  }
}

describe('StationPanel', () => {
  it("shows the commander's portrait, rank, score and presence, and links to the board", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer())
    const { container } = renderPanel()

    expect(screen.getByRole('heading', { name: 'Pilot Ada' })).toBeInTheDocument()
    expect(await screen.findByText('Online')).toBeInTheDocument()
    expect(screen.getByText('#12')).toBeInTheDocument()
    expect(screen.getByText('90,000')).toBeInTheDocument()
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/0?7\./)
    expect(screen.getByRole('link', { name: 'View on leaderboard' })).toHaveAttribute(
      'href',
      `/leaderboard?station=${stationId}`,
    )
    await expectNoAxeViolations(container)
  })

  it('shows when a player who is away was last online', async () => {
    const lastSeenAt = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      answer({ is_online: false, last_seen_at: lastSeenAt }),
    )
    renderPanel()

    expect(await screen.findByText('Last online 3 h ago')).toBeInTheDocument()
  })

  it('has no leaderboard link for a player who is not on the board', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer({ standing: null }))
    renderPanel()

    expect(await screen.findByText('Not on the leaderboard yet')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('loads the commander again after a failure', async () => {
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(answer())
    renderPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Online')).toBeInTheDocument()
  })

  it('tells where a drifting station goes, and only the owner how to steer', () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer())
    const course = { to: { x: 440, y: -25 }, speedUnitsPerHour: 4, startedAt: 0 }
    const { unmount } = renderPanel({ course, arrivesAtMs: Date.now() + 2 * 3_600_000 })
    expect(screen.getByText(/^Course to X: 440 \| Y: -25\. Parks in 2h/)).toBeInTheDocument()
    expect(screen.queryByText(/^Drag your station/)).not.toBeInTheDocument()
    unmount()

    renderPanel(
      { course: { ...course, startedAt: null } },
      { playerStation: buildPlayerStation({ id: stationId }), drift: buildStationDrift() },
    )
    expect(screen.getByText(/Waits for supplies to drift on\.$/)).toBeInTheDocument()
    expect(screen.getByText(/^Drag your station/)).toBeInTheDocument()
  })

  describe('with a help request', () => {
    const inventory = [
      { resourceKey: 'metals', amount: 500 },
      { resourceKey: 'water', amount: 40 },
    ]
    const helpRequest = buildHelpRequest()
    const sendButton = () => screen.getByRole('button', { name: 'Send the help crate' })

    it('sends the whole crate with one click', async () => {
      const { requestsTo } = stubMarketApi()
      const context = buildMapPanelContext()
      const { container, update } = renderPanel({ helpRequest }, { inventory }, context)
      const card = within(screen.getByRole('region', { name: 'Help crate' }))
      expect(card.getByText('+3,200 belt reputation')).toBeInTheDocument()
      await expectNoAxeViolations(container)

      fireEvent.click(sendButton())

      expect(await screen.findByRole('status')).toHaveTextContent('+3,200 belt reputation')
      expect(requestsTo('sendHelp').map(({ url }) => url.pathname)).toEqual([
        `/v1/help/requests/${helpRequest.id}/send`,
      ])
      expect(context.onHelpSent).toHaveBeenCalledOnce()

      update({ helpRequest: null })
      expect(screen.getByRole('status')).toHaveTextContent('+3,200 belt reputation')
      update({ helpRequest: { ...helpRequest, id: 'another-request' } })
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(sendButton()).toBeInTheDocument()
    })

    it('tries again with the same key after a refusal, and says why', async () => {
      const { requestsTo } = stubMarketApi({
        sendHelp: () =>
          routeResponse(apiRoutes.help.sendHelp, 404, { error: 'help_request_not_found' }),
      })
      renderPanel({ helpRequest }, { inventory })

      fireEvent.click(sendButton())
      const card = within(screen.getByRole('region', { name: 'Help crate' }))
      expect(await card.findByRole('alert')).toHaveTextContent('no longer needed')
      fireEvent.click(sendButton())
      await waitFor(() => expect(requestsTo('sendHelp')).toHaveLength(2))

      const keys = requestsTo('sendHelp').map(({ headers }) => headers.get('idempotency-key'))
      expect(keys[0]).toBeTruthy()
      expect(keys[1]).toBe(keys[0])
    })

    it('cannot be sent in part', () => {
      stubMarketApi()
      renderPanel({ helpRequest }, { inventory: [inventory[0]] })

      expect(sendButton()).toBeDisabled()
      expect(screen.getByText('0 / 40 (40 missing)')).toBeInTheDocument()
    })

    it.each([
      ['Needs a Trade Dock', { tradeDock: null }, 1],
      [
        'Every trade ship is away',
        { trips: [toMarketTrip(buildHelpTrip()), toMarketTrip(buildHelpTrip())] },
        1,
      ],
      [/^Too large for your trade ships/, {}, 1_000],
    ] as const)('says %s', (text, snapshot, times) => {
      stubMarketApi()
      const large = helpRequest.resources.map((line) => ({ ...line, amount: line.amount * times }))
      const market = buildMarketFeed({
        snapshot: buildMarketSnapshot({ ...snapshot } as Partial<MarketSnapshot>),
      })
      renderPanel(
        { helpRequest: { ...helpRequest, resources: large } },
        { inventory: inventory.map((row) => ({ ...row, amount: 1_000_000 })) },
        buildMapPanelContext({ market }),
      )

      expect(sendButton()).toBeDisabled()
      expect(screen.getByText(text)).toBeInTheDocument()
    })

    it('offers nothing to send to oneself', () => {
      stubMarketApi()
      renderPanel(
        { helpRequest },
        { playerStation: buildPlayerStation({ id: stationId }), inventory },
      )

      expect(screen.getByText('You wait for this help crate')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /help crate/ })).not.toBeInTheDocument()
    })
  })
})
