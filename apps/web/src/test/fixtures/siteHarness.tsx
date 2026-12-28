import {
  apiRoutes,
  type RouteContract,
  type SitePublisher,
  type SiteResponse,
} from '@beltwork/contracts'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../../features/auth/authSessionContext'
import { AddressProbe } from './AddressProbe'
import { requestErrorResponse, routeResponse } from './apiResponses'
import { buildAuthSession } from './authSession'

const emptyPublisher: SitePublisher = {
  name: null,
  address: null,
  phone: null,
  email: null,
  registration: null,
  vat_number: null,
  host: null,
  mediator: null,
}

export function buildSiteResponse({
  publisher,
  ...fields
}: Partial<Omit<SiteResponse, 'publisher'>> & {
  publisher?: Partial<SitePublisher>
} = {}): SiteResponse {
  return { email_available: true, ...fields, publisher: { ...emptyPublisher, ...publisher } }
}

type SentRequest = { path: string; body: unknown }

/**
 * Answers `GET /v1/site` with `site` (`null` fails) and each POST with `answer`, which a test may
 * change between two requests. `sent` holds the bodies of the posts.
 */
export function stubSiteApi(site: SiteResponse | null, route?: RouteContract) {
  const api = {
    sent: [] as SentRequest[],
    siteRequests: 0,
    answer: (): Response | Promise<Response> => {
      if (route === undefined) {
        throw new Error('no route to post to')
      }
      return routeResponse(route, 200, { ok: true })
    },
  }
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input))
    if (pathname === apiRoutes.site.getSite.path) {
      api.siteRequests += 1
      return site === null
        ? requestErrorResponse(500, { error: 'internal_error' })
        : routeResponse(apiRoutes.site.getSite, 200, site)
    }
    api.sent.push({ path: pathname, body: JSON.parse(String(init?.body)) as unknown })
    return api.answer()
  })
  return api
}

type SiteHarnessOptions = {
  path?: string
  /** Signed out by default. */
  session?: AuthSessionContextValue
}

/** Renders `ui` at the address `path`, which `address()` reads again. */
export function renderOnSite(ui: ReactNode, { path = '/', session }: SiteHarnessOptions = {}) {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <AuthSessionContext.Provider value={session ?? { ...buildAuthSession(), hasSession: false }}>
        <div data-testid="page">{ui}</div>
        <AddressProbe />
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
  return {
    ...view,
    page: view.getByTestId('page'),
    address: () => view.getByTestId('address').textContent,
  }
}
