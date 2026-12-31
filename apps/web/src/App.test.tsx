import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeAll, beforeEach, vi } from 'vitest'
import App from './App'
import { expectNoAxeViolations } from './test/axe'
import { buildContractsResponse } from './test/fixtures/contractResponses'
import { buildHubsResponse } from './test/fixtures/marketResponses'
import { buildShopResponse } from './test/fixtures/shopResponses'
import { buildSiteResponse } from './test/fixtures/siteHarness'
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

// The first test to open the station would otherwise wait for its modules, longer than a query does on
// a busy computer.
beforeAll(async () => {
  await Promise.all([
    import('./components/station/AuthenticatedShell'),
    import('./pages/StationPage'),
  ])
}, 30_000)

describe('Login page', () => {
  function renderAppAt(path: string) {
    window.history.replaceState(null, '', path)
    return render(
      <BrowserRouter>
        <App />
      </BrowserRouter>,
    )
  }

  let sessionExists = false
  let isLoginRefused = false
  let journalCallCount = 0
  let bootstrapBody: unknown = null
  let catalogFailuresLeft = 0
  /** `null` for a station without one. */
  let tradeDockLevel: number | null = null
  let isShopEnabled = false
  /** The `next_change_at` of the next station snapshot only, so the shell reloads once then. */
  let nextChangeAtOnce: string | null = null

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

  /** With a body built from its contract schema. */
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

    if (pathname.endsWith('/v1/site')) {
      return routeResponse(apiRoutes.site.getSite, 200, buildSiteResponse())
    }

    if (pathname.endsWith('/v1/settings/account/delete')) {
      sessionExists = false
      return routeResponse(apiRoutes.auth.deleteAccount, 200, { ok: true })
    }

    if (pathname.endsWith('/v1/auth/password-reset')) {
      sessionExists = true
      return routeResponse(apiRoutes.auth.resetPassword, 200, buildAuthenticatedSession())
    }

    if (pathname.endsWith('/v1/auth/login') && isLoginRefused) {
      return routeResponse(apiRoutes.auth.login, 401, { error: 'invalid_credentials' })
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
      const nextChangeAt = nextChangeAtOnce
      nextChangeAtOnce = null
      return routeResponse(
        apiRoutes.station.getStation,
        200,
        buildStationSnapshotResponse({
          inventory: stationInventory,
          next_change_at: nextChangeAt,
          ...(tradeDockLevel === null
            ? {}
            : {
                buildings: [
                  buildStationBuilding({
                    building_type: 'trade_dock',
                    level: tradeDockLevel,
                    slot_index: 2,
                  }),
                ],
              }),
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

    if (pathname.endsWith('/v1/journal/away-summary') && method === 'GET') {
      return routeResponse(apiRoutes.journal.awaySummary, 200, { summary: null })
    }

    if (pathname.endsWith('/v1/shop') && method === 'GET') {
      return routeResponse(
        apiRoutes.shop.getShop,
        200,
        buildShopResponse(isShopEnabled ? {} : { enabled: false, vip: null }),
      )
    }

    if (pathname.endsWith('/v1/map') && method === 'GET') {
      return routeResponse(
        apiRoutes.map.getMap,
        200,
        buildMapSnapshotResponse({ stations: [buildMapStation()] }),
      )
    }

    if (pathname.endsWith('/v1/map/ships') && method === 'GET') {
      return routeResponse(apiRoutes.map.getMapShips, 200, {
        is_full: true,
        cursor: '1-0',
        ships: [],
        stations: [],
      })
    }

    if (pathname.endsWith('/v1/wallet') && method === 'GET') {
      return routeResponse(
        apiRoutes.wallet.getWallet,
        200,
        buildWalletResponse({ balance_credits: 4_250, in_transit_credits: 120 }),
      )
    }

    if (pathname.endsWith('/v1/contracts') && method === 'GET') {
      // The fixture's gate is level 5.
      return routeResponse(apiRoutes.contract.listContracts, 200, buildContractsResponse())
    }

    if (pathname.endsWith('/v1/hubs') && method === 'GET') {
      return routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse())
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
    isLoginRefused = false
    journalCallCount = 0
    nextChangeAtOnce = null
    bootstrapBody = null
    catalogFailuresLeft = 0
    tradeDockLevel = null
    isShopEnabled = false

    vi.spyOn(window, 'fetch').mockImplementation(async (input, init) =>
      answer(new URL(String(input)).pathname, init?.method),
    )
  })

  it('shows the landing page at the root when no session exists', async () => {
    renderAppAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: /trading station/i })).toBeVisible()
    expect(window.location.pathname).toBe('/')
    expect(screen.queryByLabelText(/completion banner/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('link', { name: /log in/i })[0])

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('opens the station of a new guest from the landing page', async () => {
    renderAppAt('/')

    fireEvent.click((await screen.findAllByRole('button', { name: /start now/i }))[0])

    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
  })

  it('shows every way to sign in on the login page', async () => {
    renderAppAt('/login')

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

  it('says in a phone app that the game is offline, as often as the server stays silent', async () => {
    vi.stubEnv('VITE_NATIVE_APP', 'true')
    const answerOf = vi.mocked(window.fetch).getMockImplementation()
    let isServerOff = true
    vi.mocked(window.fetch).mockImplementation((...call) =>
      isServerOff ? Promise.reject(new TypeError('Failed to fetch')) : answerOf!(...call),
    )
    sessionExists = true
    renderAppAt('/station')

    expect(await screen.findByRole('heading', { name: 'Beltwork is offline' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Beltwork is offline' })).toBeInTheDocument()

    isServerOff = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Beltwork is offline' })).not.toBeInTheDocument()
    })
    expect(screen.queryByRole('heading', { name: /log in/i })).not.toBeInTheDocument()
    vi.unstubAllEnvs()
  })

  it('redirects root to station when a session exists', async () => {
    sessionExists = true
    renderAppAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
  })

  it.each([
    { path: '/help', title: 'Help' },
    { path: '/contact', title: 'Contact' },
    { path: '/forgot-password', title: 'Forgot your password?' },
    { path: '/reset-password', title: 'Choose a new password' },
    { path: '/legal/terms', title: null },
    { path: '/legal/sales', title: null },
    { path: '/legal/privacy', title: null },
    { path: '/legal/notice', title: null },
  ])('opens $path with and without a session', async ({ path, title }) => {
    const { unmount } = renderAppAt(path)
    const heading = await screen.findByRole('heading', { level: 1 })
    if (title !== null) {
      expect(heading).toHaveTextContent(title)
    }
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Log in' }),
    ).toBeInTheDocument()
    unmount()

    sessionExists = true
    renderAppAt(path)
    expect(await screen.findByRole('link', { name: 'Back to your station' })).toBeInTheDocument()
    expect(window.location.pathname).toBe(path)
  })

  it('shows the landing page to a player at /about', async () => {
    sessionExists = true
    renderAppAt('/about')

    expect(await screen.findByRole('heading', { level: 1, name: /trading station/i })).toBeVisible()
    expect(window.location.pathname).toBe('/about')
    expect(screen.queryByRole('button', { name: 'Start now' })).not.toBeInTheDocument()
  })

  it('says when an address leads nowhere, with a way home', async () => {
    const { container, unmount } = renderAppAt('/nowhere')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/nowhere')
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
    await expectNoAxeViolations(container)
    unmount()

    sessionExists = true
    renderAppAt('/nowhere')
    expect(await screen.findByRole('link', { name: 'Go to your station' })).toHaveAttribute(
      'href',
      '/station',
    )
  })

  it('goes from the game to the help and back', async () => {
    sessionExists = true
    renderAppAt('/station')
    const menu = await screen.findByRole('complementary', { name: 'Station menu' })
    fireEvent.click(within(menu).getByRole('link', { name: 'Help' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Help' })).toBeInTheDocument()
    expect(document.title).toBe('Help - Beltwork')

    fireEvent.click(screen.getByRole('link', { name: 'Back to your station' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(document.title).toBe('Beltwork')
  })

  it('says when the password is wrong, and stays on the login page', async () => {
    isLoginRefused = true
    renderAppAt('/login')
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'pilot@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('the password is not right')
    expect(window.location.pathname).toBe('/login')
  })

  it('opens the station with a new password, and drops the token from the address', async () => {
    renderAppAt('/reset-password#token=secret')
    const field = await screen.findByLabelText('New password')
    // An effect drops it, which may run after the field is on the page.
    await waitFor(() => expect(window.location.hash).toBe(''))

    fireEvent.change(field, { target: { value: 'new-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and open my station' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^station$/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/station')
  })

  it('shows the landing page once the account is deleted', async () => {
    sessionExists = true
    renderAppAt('/account')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete for good' }))

    expect(await screen.findByRole('heading', { level: 1, name: /trading station/i })).toBeVisible()
    expect(window.location.pathname).toBe('/')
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
    expect(screen.getByRole('link', { name: 'Map' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /market/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /account settings/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^commander profile/i })).toHaveAttribute(
      'href',
      '/account',
    )
    expect(screen.getByRole('link', { name: /^commander profile: /i })).toHaveAttribute(
      'href',
      '/account',
    )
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

  // jsdom has no layout, so these check what it follows from: the canvas section is in the shell's
  // flow, and is not lifted out of it by `fixed`, which made it paint over the credits and the
  // status bar.
  it.each([
    { path: '/station', canvasName: 'Station page canvas' },
    { path: '/map', canvasName: 'Map page canvas' },
  ])(
    'keeps the credits and the status bar above the canvas at $path',
    async ({ path, canvasName }) => {
      sessionExists = true
      renderAppAt(path)

      const canvasPage = await screen.findByRole('region', { name: canvasName })
      const shell = screen.getByRole('region', { name: 'Station page' })
      const credits = screen.getByRole('region', { name: 'Credits' })
      const statusBar = await screen.findByRole('region', { name: 'Station constraints' })

      expect(shell).toContainElement(canvasPage)
      for (const shellBar of [credits, statusBar]) {
        expect(shell).toContainElement(shellBar)
        expect(
          shellBar.compareDocumentPosition(canvasPage) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(shellBar).not.toContainElement(canvasPage)
      }
      expect(canvasPage).not.toHaveClass('fixed')
      expect(canvasPage).not.toHaveClass('absolute')
      // `isolate` keeps the z-indexes of the canvas overlays and side panel inside the page.
      expect(canvasPage).toHaveClass('relative', 'isolate', 'flex-1')
    },
  )

  it('renders market at /market when authenticated', async () => {
    sessionExists = true
    renderAppAt('/market')

    expect(await screen.findByRole('region', { name: 'Market' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /market/i })).toHaveAttribute('aria-current', 'page')
  })

  it('shows no contracts entry to a station without a Trade Dock or below the gate', async () => {
    sessionExists = true
    tradeDockLevel = 4
    renderAppAt('/station')

    expect(await screen.findByRole('link', { name: 'Market' })).toBeInTheDocument()
    // The level of the gate is loaded once the station has a Trade Dock.
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(window.fetch)
          .mock.calls.some(([input]) => String(input).endsWith('/v1/contracts')),
      ).toBe(true),
    )
    expect(screen.queryByRole('link', { name: 'Contracts' })).not.toBeInTheDocument()
  })

  it('shows the contracts entry at the Trade Dock gate, and renders contracts at /contracts', async () => {
    sessionExists = true
    tradeDockLevel = 5
    renderAppAt('/contracts')

    expect(await screen.findByRole('link', { name: 'Contracts' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(await screen.findByRole('heading', { name: 'Contracts' })).toBeInTheDocument()
  })

  it('shows the store button only while the store is open, and renders the store at /store', async () => {
    sessionExists = true
    isShopEnabled = true
    const { unmount } = renderAppAt('/account')
    // One in the menu, and one in the header of a phone.
    expect(await screen.findAllByRole('link', { name: 'Store' })).toHaveLength(2)
    fireEvent.click(screen.getAllByRole('link', { name: 'Store' })[0])
    expect(await screen.findByRole('heading', { name: 'Store' })).toBeInTheDocument()
    unmount()

    isShopEnabled = false
    renderAppAt('/account')
    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Store' })).not.toBeInTheDocument()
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

  it('loads the catalog and the away summary once, not on every page', async () => {
    sessionExists = true
    renderAppAt('/account')
    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: /journal/i }))
    expect(await screen.findByRole('heading', { name: /journal/i })).toBeInTheDocument()

    const requestsTo = (path: string) =>
      vi.mocked(window.fetch).mock.calls.filter(([input]) => String(input).endsWith(path))
    expect(requestsTo('/v1/catalog')).toHaveLength(1)
    expect(requestsTo('/v1/journal/away-summary')).toHaveLength(1)
  })

  it('renders account at /account when authenticated', async () => {
    sessionExists = true
    renderAppAt('/account')

    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()
  })

  it('opens the wallet ledger in a side panel from the credits of the shell header', async () => {
    sessionExists = true
    renderAppAt('/account')

    const credits = await screen.findByRole('region', { name: 'Credits' })
    expect(await within(credits).findByText('4,250 cr')).toBeInTheDocument()
    expect(credits).toHaveTextContent('In transit 120 cr')
    expect(screen.queryByText('Starting grant')).not.toBeInTheDocument()

    const opener = within(credits).getByRole('button', { name: /^credits/i })
    opener.focus()
    fireEvent.click(opener)

    const panel = screen.getByRole('dialog', { name: 'Wallet' })
    expect(credits).not.toContainElement(panel)
    expect(await within(panel).findByText('Starting grant')).toBeInTheDocument()

    // A link of the menu, which stays beside the panel on a wide screen, closes it.
    fireEvent.click(screen.getByRole('link', { name: 'Journal', hidden: true }))
    expect(screen.queryByRole('dialog', { name: 'Wallet' })).not.toBeInTheDocument()
  })

  it('opens the storage over the current page from the storage gauge', async () => {
    sessionExists = true
    renderAppAt('/account')
    await screen.findByRole('heading', { name: /account settings/i })

    fireEvent.click(await screen.findByRole('button', { name: 'Open the storage' }))

    const panel = screen.getByRole('dialog')
    expect(window.location.pathname).toBe('/account')
    expect(panel).toHaveTextContent(/storage/i)

    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/account')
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

  it('warns and disconnects guest on logout, from the account page', async () => {
    sessionExists = true
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    renderAppAt('/account')

    fireEvent.click(await screen.findByRole('button', { name: /disconnect/i }))

    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
    expect(confirmSpy).toHaveBeenCalled()
  })

  it('opens the station menu as a drawer that the keyboard can close', async () => {
    sessionExists = true
    const { container } = renderAppAt('/account')
    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()
    await expectNoAxeViolations(container)

    const menuButton = screen.getByRole('button', { name: 'Menu' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton).toHaveAttribute('aria-controls', 'station-menu')
    const menu = screen.getByRole('complementary', { name: 'Station menu' })
    expect(menu).toHaveClass('invisible')

    menuButton.focus()
    fireEvent.click(menuButton)
    expect(menuButton).toHaveAttribute('aria-expanded', 'true')
    expect(menu).not.toHaveClass('invisible')
    expect(menu).toHaveFocus()

    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton).toHaveFocus()

    fireEvent.click(menuButton)
    fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' }))
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
  })

  it('reloads the shell when an event falls due, shows its completion banner, and keeps it visible across authenticated pages', async () => {
    sessionExists = true
    nextChangeAtOnce = new Date(Date.now() + 50).toISOString()
    renderAppAt('/account')

    expect(await screen.findByRole('heading', { name: /account settings/i })).toBeInTheDocument()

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
