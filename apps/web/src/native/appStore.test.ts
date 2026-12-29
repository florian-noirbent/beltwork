import type { Product, Transaction } from '@capgo/native-purchases'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { plugin, platform } = vi.hoisted(() => ({
  platform: { name: 'ios' },
  plugin: {
    getProducts: vi.fn(),
    purchaseProduct: vi.fn(),
    getPurchases: vi.fn(),
    getUnfinishedTransactions: vi.fn(),
    finishTransaction: vi.fn(),
    restorePurchases: vi.fn(),
  },
}))

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => platform.name } }))
vi.mock('@capgo/native-purchases', () => ({
  NativePurchases: plugin,
  PURCHASE_TYPE: { INAPP: 'inapp', SUBS: 'subs' },
}))

async function loadStore(name: 'ios' | 'android') {
  platform.name = name
  vi.resetModules()
  return import('./appStore')
}

const transaction = (transactionId: string, productIdentifier = 'vip') =>
  ({ transactionId, productIdentifier }) as Transaction

const purchase = (transactionId: string, isUnfinished: boolean) => ({
  transactionId,
  storeProductId: 'vip',
  isUnfinished,
})

const PLAN = { identifier: 'monthly', planIdentifier: 'vip', priceString: '5,99 €' } as Product

beforeEach(() => {
  for (const mock of Object.values(plugin)) {
    mock.mockReset().mockResolvedValue(undefined)
  }
})

describe('the store of the phone', () => {
  it('tells the prices it knows, also of a subscription of Google', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { fetchStorePrices } = await loadStore('android')
    plugin.getProducts.mockResolvedValueOnce({ products: [PLAN] }).mockRejectedValueOnce('no deal')
    expect(await fetchStorePrices({ subscriptionId: 'vip', dealIds: ['pack'] })).toEqual({
      vip: '5,99 €',
    })
  })

  it('reads one thing at a time, and shows the price of the plan it sells', async () => {
    const store = await loadStore('android')
    let open = 0
    let mostOpen = 0
    const answer = <T>(value: T) =>
      async function read() {
        open += 1
        mostOpen = Math.max(mostOpen, open)
        await new Promise((resolve) => setTimeout(resolve, 1))
        open -= 1
        return value
      }
    const yearly = { ...PLAN, identifier: 'yearly', priceString: '59,99 €' }
    plugin.getProducts.mockImplementation(answer({ products: [PLAN, yearly] }))
    plugin.getPurchases.mockImplementation(answer({ purchases: [] }))
    const [prices] = await Promise.all([
      store.fetchStorePrices({ subscriptionId: 'vip', dealIds: ['pack'] }),
      store.readStorePurchases(),
    ])
    expect(prices).toEqual({ vip: '5,99 €' })
    expect(mostOpen).toBe(1)
  })

  it('buys for the order, and leaves the confirmation to the API', async () => {
    const { appStore, buyFromStore } = await loadStore('android')
    expect(appStore).toBe('google')
    plugin.getProducts.mockResolvedValue({ products: [PLAN] })
    plugin.purchaseProduct.mockResolvedValue(transaction('t1'))

    expect(await buyFromStore('vip', true, 'order-1')).toEqual(purchase('t1', true))

    expect(plugin.purchaseProduct).toHaveBeenCalledExactlyOnceWith({
      productIdentifier: 'vip',
      productType: 'subs',
      planIdentifier: 'monthly',
      appAccountToken: 'order-1',
      autoAcknowledgePurchases: false,
    })
  })

  it('opens the payment sheet once no read is left', async () => {
    const store = await loadStore('android')
    const calls: string[] = []
    plugin.getPurchases.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      calls.push('read')
      return { purchases: [] }
    })
    plugin.purchaseProduct.mockImplementation(() => {
      calls.push('buy')
      return Promise.resolve(transaction('t1', 'pack'))
    })
    const first = store.readStorePurchases()
    const payment = store.buyFromStore('pack', false, 'order-1')
    await Promise.all([first, store.readStorePurchases(), payment])
    expect(calls).toEqual(['read', 'read', 'buy'])
  })

  it.each([
    [{ code: 'USER_CANCELED', message: 'Purchase is not purchased' }, 'cancelled'],
    [{ message: 'User cancelled' }, 'cancelled'],
    [{ code: 'PURCHASE_PENDING', message: 'Purchase is pending' }, 'pending'],
    [{ message: 'Transaction pending' }, 'pending'],
    [{ code: 'ITEM_ALREADY_OWNED' }, 'owned'],
  ])('reads %o as %s', async (error, outcome) => {
    const { buyFromStore } = await loadStore('ios')
    plugin.purchaseProduct.mockRejectedValue(error)
    expect(await buyFromStore('pack', false, 'order-1')).toBe(outcome)
  })

  it('fails when the store could not sell', async () => {
    const { buyFromStore } = await loadStore('ios')
    plugin.purchaseProduct.mockRejectedValue(new Error('no network'))
    await expect(buyFromStore('pack', false, 'order-1')).rejects.toThrow('no network')
  })

  it('reads and finishes the purchases of Apple', async () => {
    const store = await loadStore('ios')
    plugin.getUnfinishedTransactions.mockResolvedValue({ transactions: [transaction('1')] })
    plugin.getPurchases.mockResolvedValue({ purchases: [transaction('1'), transaction('2')] })
    expect(await store.readStorePurchases()).toEqual([purchase('1', true), purchase('2', false)])

    await store.reloadStorePurchases()
    expect(plugin.restorePurchases).toHaveBeenCalledOnce()
    await store.finishStorePurchase(purchase('1', true))
    expect(plugin.finishTransaction).toHaveBeenCalledExactlyOnceWith({ transactionId: '1' })
  })

  it('never confirms a purchase to Google', async () => {
    const store = await loadStore('android')
    plugin.getPurchases.mockResolvedValue({ purchases: [transaction('1')] })
    expect(await store.readStorePurchases()).toEqual([purchase('1', false)])
    await store.reloadStorePurchases()
    await store.finishStorePurchase(purchase('1', true))
    expect(plugin.restorePurchases).not.toHaveBeenCalled()
    expect(plugin.finishTransaction).not.toHaveBeenCalled()
  })
})
