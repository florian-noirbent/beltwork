import {
  apiRoutes,
  type DailyGift,
  type JournalEventType,
  type ShopDeal,
  type ShopResponse,
  type ShopVip,
} from '@beltwork/contracts'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { PopupQueueProvider } from '../../components/popup/PopupQueueProvider'
import { AuthSessionContext } from '../../features/auth/authSessionContext'
import { JournalNotificationsContext } from '../../features/journal/journalNotificationsContext'
import { ShopProvider } from '../../features/shop/ShopProvider'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { WalletContext } from '../../features/wallet/walletContext'
import type { BuildingRow, Profile } from '../../types/app'
import { routeResponse } from './apiResponses'
import { buildAuthSession } from './authSession'
import { CatalogTestProvider } from './CatalogTestProvider'
import { buildObjectivesResponse } from './objectiveResponses'
import { buildShopResponse } from './shopResponses'
import { buildStationContextValue } from './stationContext'
import { buildWalletContextValue } from './walletContext'

export const DEAL_ENDS_AT = '2100-01-01T00:00:00.000Z'

/**
 * Answers the store routes and the journal of purchases from `state`, which a test may change between two loads, and the
 * objectives, of which one asks for metal plates. `requests` holds each call, such as `POST /v1/shop/vip/cancel`.
 */
export function stubShopApi(shop: Partial<ShopResponse> = {}) {
  const state: { shop: ShopResponse; receivedDealIds: string[] } = {
    shop: buildShopResponse(shop),
    receivedDealIds: [],
  }
  const requests: string[] = []
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input))
    const request = `${init?.method ?? 'GET'} ${pathname}`
    requests.push(request)
    if (request === 'GET /v1/shop') {
      return routeResponse(apiRoutes.shop.getShop, 200, state.shop)
    }
    if (request === 'GET /v1/journal/events') {
      return routeResponse(apiRoutes.journal.listEvents, 200, {
        events: state.receivedDealIds.map((dealId, index) => ({
          id: `00000000-0000-4000-8000-00000000000${index}`,
          event_type: 'shop.purchase.received.v1',
          importance: 'important' as const,
          description: `${dealId} received. Thank you for supporting the game.`,
          metadata: { deal_id: dealId },
          occurred_at: '2026-03-12T17:00:00.000Z',
        })),
        next_cursor: null,
      })
    }
    if (request === 'GET /v1/objectives') {
      const [objective] = buildObjectivesResponse().objectives
      return routeResponse(apiRoutes.objective.listObjectives, 200, {
        objectives: [{ ...objective, blueprint_id: 'refine_metal_plates' }],
        contract_steps: [],
      })
    }
    if (request === 'POST /v1/shop/gift/claim') {
      const gift: DailyGift = {
        ...state.shop.daily_gift!,
        is_first: false,
        received: { credits: 0, resources: [{ resource_key: 'water', amount: 14 }] },
      }
      state.shop = { ...state.shop, daily_gift: gift }
      return routeResponse(apiRoutes.shop.claimGift, 200, gift)
    }
    if (request === 'POST /v1/shop/vip/cancel') {
      const vip: ShopVip = { ...state.shop.vip!, status: 'cancelled' }
      state.shop = { ...state.shop, vip }
      return routeResponse(apiRoutes.shop.cancelVip, 200, vip)
    }
    const shownId = /^POST \/v1\/shop\/deals\/([^/]+)\/show$/.exec(request)?.[1]
    const shown = state.shop.deals.find(({ id }) => id === shownId)
    if (shown !== undefined) {
      const deal: ShopDeal = { ...shown, ends_at: DEAL_ENDS_AT }
      state.shop = {
        ...state.shop,
        deals: state.shop.deals.map((other) => (other.id === deal.id ? deal : other)),
      }
      return routeResponse(apiRoutes.shop.showDeal, 200, deal)
    }
    throw new Error(`unexpected request ${request}`)
  })
  return { state, requests }
}

type ShopHarnessOptions = {
  path?: string
  profile?: Partial<Profile>
  buildings?: BuildingRow[]
}

/** Renders `ui` in the providers of the shell that the store reads, on the page `path`. */
export function renderInShop(ui: ReactNode, options: ShopHarnessOptions = {}) {
  const wallet = buildWalletContextValue()
  const station: StationContextValue = buildStationContextValue({
    playerStation: {
      id: 'station-1',
      x: 0,
      y: 0,
      course: null,
      tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
    },
    buildings: options.buildings ?? [],
  })
  const tree = (session: ReturnType<typeof buildAuthSession>, journalTypes: JournalEventType[]) => (
    <MemoryRouter initialEntries={[options.path ?? '/station']}>
      <AuthSessionContext.Provider value={session}>
        <StationContext.Provider value={station}>
          <WalletContext.Provider value={wallet}>
            <JournalNotificationsContext.Provider
              value={{
                notifications: journalTypes.map((eventType) => ({
                  id: eventType,
                  eventType,
                  importance: 'info',
                  description: '',
                  metadata: {},
                  occurredAt: '2026-03-12T17:00:00.000Z',
                  expiresAt: 0,
                })),
                dismissNotification: vi.fn(),
              }}
            >
              <ShopProvider>
                <PopupQueueProvider>
                  <CatalogTestProvider>{ui}</CatalogTestProvider>
                </PopupQueueProvider>
              </ShopProvider>
            </JournalNotificationsContext.Provider>
          </WalletContext.Provider>
        </StationContext.Provider>
      </AuthSessionContext.Provider>
    </MemoryRouter>
  )
  const session = buildAuthSession({ authType: 'local', ...options.profile })
  const view = render(tree(session, []))
  return {
    ...view,
    session,
    station,
    wallet,
    /** The journal gets a new entry of the type. */
    announce: (type: JournalEventType) => view.rerender(tree(session, [type])),
    saveAccount: () => view.rerender(tree(buildAuthSession({ authType: 'local' }), [])),
  }
}
