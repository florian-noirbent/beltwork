import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppStorePurchase } from '../../native/appStore'
import { StorePage } from '../../pages/StorePage'
import { routeResponse } from '../../test/fixtures/apiResponses'
import { DEAL_ENDS_AT, renderInShop, stubShopApi } from '../../test/fixtures/shopHarness'
import { buildShopDeal, buildShopVip } from '../../test/fixtures/shopResponses'
import { DeleteAccount } from '../account/DeleteAccount'
import { PaymentPopup } from './PaymentPopup'

const { store, watchers } = vi.hoisted(() => ({
  watchers: new Set<(purchase: unknown) => void>(),
  store: {
    appStore: 'apple',
    fetchStorePrices: vi.fn(),
    buyFromStore: vi.fn(),
    readStorePurchases: vi.fn(),
    reloadStorePurchases: vi.fn(),
    finishStorePurchase: vi.fn(),
    watchStorePurchases: (onPurchase: (purchase: unknown) => void) => {
      watchers.add(onPurchase)
      return () => watchers.delete(onPurchase)
    },
  },
}))
vi.mock('../../native/appStore', () => store)

const deal = buildShopDeal({ ends_at: DEAL_ENDS_AT })
const ORDER_TOKEN = '0b5e2f3c-1c5d-4a7e-9a55-5b1f8f5c2d11'
const bought: AppStorePurchase = {
  storeProductId: deal.store_product_id,
  transactionId: 't1',
  isUnfinished: true,
}

/** The routes of the phone stores, next to those of `stubShopApi`. */
function stubAppApi(shop: Parameters<typeof stubShopApi>[0] = {}) {
  const api = stubShopApi({ deals: [deal], ...shop })
  const answerShop = vi.mocked(window.fetch).getMockImplementation()!
  const submitted: { status: number; body: object } = { status: 200, body: { status: 'delivered' } }
  vi.mocked(window.fetch).mockImplementation(async (input, init) => {
    const { pathname, search } = new URL(String(input))
    if (pathname === '/v1/shop') {
      expect(search).toBe('?store=apple')
    }
    if (pathname.endsWith('/orders')) {
      api.requests.push(`POST ${pathname}`)
      return routeResponse(apiRoutes.shop.createStoreOrder, 200, {
        order_token: ORDER_TOKEN,
        store_product_id: deal.store_product_id,
      })
    }
    if (pathname === '/v1/shop/store-purchases') {
      api.requests.push(`POST ${pathname}`)
      return new Response(JSON.stringify(submitted.body), {
        status: submitted.status,
        headers: { 'content-type': 'application/json' },
      })
    }
    return answerShop(input, init)
  })
  return { ...api, submitted }
}

async function settle() {
  // The code of the stores is loaded when it is needed.
  await act(() => vi.dynamicImportSettled())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

async function renderStore() {
  const view = renderInShop(
    <>
      <StorePage />
      <PaymentPopup />
    </>,
    { path: '/store' },
  )
  await settle()
  return view
}

async function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}

beforeEach(() => {
  vi.stubEnv('VITE_NATIVE_APP', 'true')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  watchers.clear()
  store.fetchStorePrices.mockReset().mockResolvedValue({
    [deal.store_product_id]: '3,49 €',
    [buildShopVip().store_product_id]: '5,99 €',
  })
  store.buyFromStore.mockReset().mockResolvedValue(bought)
  store.readStorePurchases.mockReset().mockResolvedValue([])
  store.reloadStorePurchases.mockReset().mockResolvedValue(undefined)
  store.finishStorePurchase.mockReset().mockResolvedValue(undefined)
})

describe('purchases in a phone app', () => {
  it('sells at the price of the store, and finishes what the API delivered', async () => {
    const api = stubAppApi()
    await renderStore()
    expect(screen.getByText('3,49 €')).toBeInTheDocument()
    expect(screen.getByText('5,99 €')).toBeInTheDocument()
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()

    await press('Buy')

    expect(store.buyFromStore).toHaveBeenCalledExactlyOnceWith(
      deal.store_product_id,
      false,
      ORDER_TOKEN,
    )
    expect(api.requests).toContain(`POST /v1/shop/deals/${deal.id}/orders`)
    expect(screen.getByRole('dialog', { name: 'Payment received' })).toBeInTheDocument()
    expect(store.finishStorePurchase).toHaveBeenCalledExactlyOnceWith(bought)
  })

  it('sells nothing without the price of the store', async () => {
    store.fetchStorePrices.mockResolvedValue({})
    stubAppApi()
    await renderStore()
    expect(screen.getAllByText('The price is not available right now.')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Buy' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
  })

  it('waits for a payment that the API cannot check yet, and leaves it unfinished', async () => {
    const api = stubAppApi()
    api.submitted.status = 503
    api.submitted.body = { error: 'payments_unavailable' }
    await renderStore()
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('Your payment is not confirmed yet')
    expect(store.finishStorePurchase).not.toHaveBeenCalled()
  })

  it('tells of a refused purchase, and finishes it', async () => {
    const api = stubAppApi()
    api.submitted.body = { status: 'refused' }
    await renderStore()
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('nothing was delivered')
    expect(store.finishStorePurchase).toHaveBeenCalledOnce()
  })

  it('tells of a payment that only support can settle', async () => {
    const api = stubAppApi()
    api.submitted.status = 409
    api.submitted.body = { error: 'purchase_not_recognized' }
    await renderStore()
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('Write to us with the number')
    expect(store.finishStorePurchase).not.toHaveBeenCalled()
  })

  it('looks for a product that the store account already has', async () => {
    const api = stubAppApi()
    await renderStore()
    store.buyFromStore.mockResolvedValue('owned')
    store.readStorePurchases.mockResolvedValue([bought])
    api.submitted.status = 409
    api.submitted.body = { error: 'purchase_of_another_player' }
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('for another player of the game')
    fireEvent.click(screen.getByText('Close', { selector: 'button' }))

    api.submitted.status = 200
    api.submitted.body = { status: 'delivered' }
    await press('Buy')
    expect(screen.getByRole('dialog', { name: 'Payment received' })).toBeInTheDocument()
  })

  it('does not take another purchase for the one that the store account already has', async () => {
    const api = stubAppApi()
    await renderStore()
    store.buyFromStore.mockResolvedValue('owned')
    store.readStorePurchases.mockResolvedValue([{ ...bought, storeProductId: 'another' }])
    api.submitted.body = { status: 'delivered' }
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('for another player of the game')
  })

  it('submits a purchase once when the store tells of it twice', async () => {
    const api = stubAppApi()
    await renderStore()
    store.buyFromStore.mockImplementation(() => {
      watchers.forEach((tell) => tell(bought))
      return Promise.resolve(bought)
    })
    await press('Buy')
    expect(screen.getByRole('dialog', { name: 'Payment received' })).toBeInTheDocument()
    expect(api.requests.filter((request) => request.endsWith('store-purchases'))).toHaveLength(1)
  })

  it('opens one payment sheet, however often the player presses Buy', async () => {
    stubAppApi()
    await renderStore()
    let pay: (purchase: AppStorePurchase) => void = () => {}
    store.buyFromStore.mockReturnValue(
      new Promise((resolve) => {
        pay = resolve
      }),
    )
    await press('Buy')
    fireEvent.click(screen.getByText('Close', { selector: 'button' }))
    await press('Buy')
    pay(bought)
    await settle()
    expect(store.buyFromStore).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog', { name: 'Payment received' })).toBeInTheDocument()
  })

  it('tells the API of a payment that somebody still has to approve', async () => {
    const api = stubAppApi()
    await renderStore()
    store.buyFromStore.mockResolvedValue('pending')
    store.readStorePurchases.mockResolvedValue([bought])
    api.submitted.body = { status: 'pending' }
    await press('Buy')
    expect(screen.getByRole('dialog')).toHaveTextContent('Your payment is not confirmed yet')
    expect(api.requests).toContain('POST /v1/shop/store-purchases')
  })

  it('goes back to the store after a cancelled payment, and offers another try after a failure', async () => {
    stubAppApi()
    await renderStore()
    store.buyFromStore.mockResolvedValueOnce('cancelled')
    await press('Buy')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    store.buyFromStore.mockRejectedValueOnce(new Error('no network'))
    await press('Buy')
    expect(screen.getByRole('alert')).toHaveTextContent('could not start the payment')
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Payment received' })).toBeInTheDocument()
  })

  it('submits what was paid while the game was closed, and what the store tells later', async () => {
    store.readStorePurchases.mockResolvedValue([bought])
    const api = stubAppApi()
    const { wallet, unmount } = await renderStore()
    expect(store.finishStorePurchase).toHaveBeenCalledExactlyOnceWith(bought)
    expect(wallet.refresh).toHaveBeenCalled()

    const later = { ...bought, transactionId: 't2' }
    watchers.forEach((tell) => tell(later))
    await settle()
    expect(store.finishStorePurchase).toHaveBeenLastCalledWith(later)
    expect(api.requests.filter((request) => request.endsWith('store-purchases'))).toHaveLength(2)

    fireEvent(document, new Event('visibilitychange'))
    await settle()
    expect(api.requests.filter((request) => request.endsWith('store-purchases'))).toHaveLength(3)

    unmount()
    expect(watchers.size).toBe(0)
  })

  it('restores the purchases of the player only', async () => {
    const api = stubAppApi()
    await renderStore()
    store.readStorePurchases.mockResolvedValue([{ ...bought, isUnfinished: false }])
    api.submitted.status = 409
    api.submitted.body = { error: 'purchase_of_another_player' }
    await press('Restore purchases')
    expect(screen.getByText(/No purchase was found for this player/)).toBeInTheDocument()

    api.submitted.status = 200
    api.submitted.body = { status: 'delivered' }
    await press('Restore purchases')
    expect(screen.getByText('Your purchases are restored.')).toBeInTheDocument()
    expect(store.finishStorePurchase).not.toHaveBeenCalled()

    api.submitted.status = 503
    api.submitted.body = { error: 'payments_unavailable' }
    await press('Restore purchases')
    expect(screen.getByText(/could not be restored/)).toBeInTheDocument()

    store.reloadStorePurchases.mockRejectedValueOnce(new Error('not signed in'))
    await press('Restore purchases')
    expect(screen.getByText(/could not be restored/)).toBeInTheDocument()
  })
})

describe('VIP of a phone store', () => {
  const vip = buildShopVip({
    status: 'active',
    store: 'apple',
    paid_until: '2100-01-01T00:00:00.000Z',
  })

  it('is managed there, also from the web', async () => {
    vi.unstubAllEnvs()
    stubShopApi({ vip })
    await renderStore()
    expect(screen.getByRole('link', { name: 'Manage in the App Store' })).toHaveAttribute(
      'href',
      'https://apps.apple.com/account/subscriptions',
    )
    expect(screen.queryByRole('button', { name: 'Cancel renewal' })).not.toBeInTheDocument()
  })

  it('is not sold again after a failed payment, which is settled in the store', async () => {
    stubAppApi({ vip: { ...vip, status: 'payment_failed' } })
    await renderStore()
    expect(screen.getByText(/Update your payment method in the App Store/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
  })

  it('of Apple is to be cancelled before the account is deleted', async () => {
    stubAppApi({ vip })
    renderInShop(<DeleteAccount />, { path: '/account' })
    await settle()
    await press('Delete account')
    expect(screen.getByRole('link', { name: 'Cancel it there' })).toBeInTheDocument()
  })
})
