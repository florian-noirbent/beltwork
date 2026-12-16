import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, vi } from 'vitest'
import App from './App'
import { buildWalletEntriesResponse, buildWalletResponse } from './test/fixtures/walletResponses'
import {
  buildAuthenticatedSession,
  buildBuildableBuilding,
  buildCatalogResponse,
  captureContractErrorLog,
  buildInventoryItem,
  buildJournalEvent,
  buildJournalEventsResponse,
  buildMapSnapshotResponse,
  buildMapStation,
  buildStationBuilding,
  buildStationSnapshotResponse,
  fixtureId,
  requestErrorResponse,
  routeResponse,
  unvalidatedJsonResponse,
} from './test/fixtures/apiResponses'

/**
 * Covers login/station routing and session flow behavior.
 */
describe('Login page', () => {
  /**
   * Renders the app at a specific browser path for route assertions.
   *
   * @param path Initial browser pathname to test.
   * @returns Testing Library render result.
   */
  function renderAppAt(path: string) {
    window.history.replaceState(null, '', path)
    return render(
      <BrowserRouter>
        <App />
      </BrowserRouter>,
    )
  }

  let sessionExists = false
  let journalCallCount = 0
  let bootstrapBody: unknown = null
  let catalogFailuresLeft = 0

  const returnedEvent = buildJournalEvent({
    id: fixtureId(501),
    event_type: 'station.mining.rig.returned.v1',
    importance: 'important',
    description: 'Mining rig returned with Metals x12, Water x3!',
    occurred_at: '2026-03-12T17:01:05.000Z',
  })
  const upgradedEvent = buildJournalEvent({
    id: fixtureId(502),
    event_type: 'station.building.upgrade.finalize.v1',
    importance: 'important',
    description: 'Storage upgraded to level 3!',
    occurred_at: '2026-03-12T17:30:05.000Z',
  })
  const stationInventory = [
    buildInventoryItem({ resource_key: 'water', amount: 100 }),
    buildInventoryItem({ resource_key: 'metals', amount: 50 }),
    buildInventoryItem({ resource_key: 'conductors', amount: 25 }),
    buildInventoryItem({ resource_key: 'carbon_materials', amount: 15 }),
  ]

  /**
   * Answers each API route the app calls with a body built from its contract schema.
   *
   * @param pathname The requested path.
   * @param method The request method.
   * @returns The response of the matching route, or a `404 not_found`.
   */
  function answer(pathname: string, method: string | undefined): Response {
    if (pathname.endsWith('/v1/session/bootstrap')) {
      if (bootstrapBody !== null) {
        return unvalidatedJsonResponse(200, bootstrapBody)
      }

      return routeResponse(
        apiRoutes.auth.sessionBootstrap,
        200,
        sessionExists ? buildAuthenticatedSession() : { authenticated: false },
      )
    }

    if (pathname.endsWith('/v1/session/start-now')) {
      sessionExists = true
      return routeResponse(apiRoutes.auth.startNow, 200, buildAuthenticatedSession())
    }

    if (pathname.endsWith('/v1/session/logout')) {
      sessionExists = false
      return routeResponse(apiRoutes.auth.logout, 200, { ok: true })
    }

    if (pathname.endsWith('/v1/auth/login') && method === 'POST') {
      sessionExists = true
      return routeResponse(
        apiRoutes.auth.login,
        200,
        buildAuthenticatedSession({
          auth_type: 'local',
          display_name: 'Local Pilot',
          email: 'pilot@example.com',
        }),
      )
    }

    if (pathname.endsWith('/v1/catalog') && method === 'GET') {
      if (catalogFailuresLeft > 0) {
        catalogFailuresLeft -= 1
        return requestErrorResponse(500, { error: 'internal_error' })
      }

      return routeResponse(apiRoutes.catalog.getCatalog, 200, buildCatalogResponse())
    }

    if (pathname.endsWith('/v1/station') && method === 'GET') {
      return routeResponse(
        apiRoutes.station.getStation,
        200,
        buildStationSnapshotResponse({
          inventory: stationInventory,
          buildable_buildings: [
            buildBuildableBuilding({ id: 'fusion_reactor', name: 'Fusion Reactor' }),
            buildBuildableBuilding({ id: 'life_support', name: 'Life Support' }),
          ],
        }),
      )
    }

    if (pathname.endsWith('/v1/journal/events') && method === 'GET') {
      journalCallCount += 1
      return routeResponse(
        apiRoutes.journal.listEvents,
        200,
        buildJournalEventsResponse({
          events: journalCallCount === 1 ? [returnedEvent] : [upgradedEvent, returnedEvent],
        }),
      )
    }

    if (pathname.endsWith('/v1/map') && method === 'GET') {
      return routeResponse(
        apiRoutes.map.getMap,
        200,
        buildMapSnapshotResponse({ stations: [buildMapStation()] }),
      )
    }

    if (pathname.endsWith('/v1/wallet') && method === 'GET') {
      return routeResponse(
        apiRoutes.wallet.getWallet,
        200,
        buildWalletResponse({ balance_credits: 4_250, in_transit_credits: 120 }),
      )
    }

    if (pathname.endsWith('/v1/wallet/entries') && method === 'GET') {
      return routeResponse(apiRoutes.wallet.listEntries, 200, buildWalletEntriesResponse())
    }

    if (pathname.endsWith('/v1/station/buildings') && method === 'POST') {
      return routeResponse(
        apiRoutes.station.createBuilding,
        200,
        buildStationSnapshotResponse({
          inventory: stationInventory,
          buildings: [buildStationBuilding({ building_type: 'fusion_reactor', slot_index: 1 })],
          buildable_buildings: [
            buildBuildableBuilding({ id: 'life_support', name: 'Life Support' }),
          ],
        }),
      )
    }

    return requestErrorResponse(404, { error: 'not_found' })
  }

  beforeEach(() => {
    sessionExists = false
    journalCallCount = 0
    bootstrapBody = null
    catalogFailuresLeft = 0

    vi.spyOn(window, 'fetch').mockImplementation(async (input, init) =>
      answer(new URL(String(input)).pathname, init?.method),
    )
  })

  it('redirects root to login when no session exists', async () => {
    renderAppAt('/')

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start now/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/google sign in/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/completion banner/i)).not.toBeInTheDocument()
  })

  it('shows the sign-in page when the session bootstrap body breaks the contract', async () => {
    captureContractErrorLog()
    bootstrapBody = { authenticated: true, profile: { id: 'p-1' } }
    renderAppAt('/station')

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('redirects root to station when a session exists', async () => {
    sessionExists = true
    renderAppAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
  })

  it('redirects login to station when a session exists', async () => {
    sessionExists = true
    renderAppAt('/login')

    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
  })

  it('opens station draft after start now', async () => {
    renderAppAt('/login')

    fireEvent.click(await screen.findByRole('button', { name: /start now/i }))

    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
    // The page renders once the catalog has loaded, after the shell.
    expect(await screen.findByLabelText(/station page canvas/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^station$/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /journal/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /map/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /market/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /account settings/i })).toBeInTheDocument()
  })

  it('shows station not found for removed station sections', async () => {
    sessionExists = true
    renderAppAt('/station/buildings')

    expect(
      await screen.findByRole('heading', { name: /station page not found/i }),
    ).toBeInTheDocument()
  })

  it('redirects station to login without session', async () => {
    renderAppAt('/station')

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('renders map at /map when authenticated', async () => {
    sessionExists = true
    renderAppAt('/map')

    expect(await screen.findByLabelText(/map page canvas/i)).toBeInTheDocument()
  })

  it('renders market at /market when authenticated', async () => {
    sessionExists = true
    renderAppAt('/market')

    expect(await screen.findByRole('region', { name: 'Market' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /market/i })).toHaveAttribute('aria-current', 'page')
  })

  it('renders journal at /journal when authenticated', async () => {
    sessionExists = true
    renderAppAt('/journal')

    expect(await screen.findByRole('heading', { name: /journal/i })).toBeInTheDocument()
    expect(
      await screen.findByText(/mining rig returned with metals x12, water x3!/i),
    ).toBeInTheDocument()
  })

  it('shows a retry when the catalog fails to load, then the page once it loads', async () => {
    sessionExists = true
    catalogFailuresLeft = 1
    renderAppAt('/account')

    expect(await screen.findByText('The game catalog could not be loaded.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /account settings/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()
    expect(screen.queryByText('The game catalog could not be loaded.')).not.toBeInTheDocument()
  })

  it('renders account at /account when authenticated', async () => {
    sessionExists = true
    renderAppAt('/account')

    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()
  })

  it('shows the credits in the shell header, and the ledger on the account page', async () => {
    sessionExists = true
    renderAppAt('/account')

    const credits = await screen.findByRole('region', { name: 'Credits' })
    expect(await within(credits).findByText('4,250 cr')).toBeInTheDocument()
    expect(credits).toHaveTextContent('In transit 120 cr')
    expect(await screen.findByText('Starting grant')).toBeInTheDocument()
  })

  it('redirects map to login without session', async () => {
    renderAppAt('/map')

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('redirects account to login without session', async () => {
    renderAppAt('/account')

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('warns and disconnects guest on logout', async () => {
    sessionExists = true
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    renderAppAt('/station')

    fireEvent.click(await screen.findByRole('button', { name: /disconnect/i }))

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
    expect(confirmSpy).toHaveBeenCalled()
  })

  it('refreshes the shell, shows a completion banner, and keeps it visible across authenticated pages', async () => {
    sessionExists = true
    renderAppAt('/account')

    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /refresh station/i }))

    expect(await screen.findByText(/storage upgraded to level 3!/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /journal/i }))

    expect(await screen.findByRole('heading', { name: /journal/i })).toBeInTheDocument()
    expect(screen.getAllByText(/storage upgraded to level 3!/i).length).toBeGreaterThan(0)
    fireEvent.click(
      screen.getByRole('button', { name: /dismiss notification: storage upgraded to level 3!/i }),
    )
    expect(screen.queryByLabelText(/completion banner/i)).not.toBeInTheDocument()
  })
})
