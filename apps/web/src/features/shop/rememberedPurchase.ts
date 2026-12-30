import { shopResponseSchema, type ShopResponse } from '@beltwork/contracts'
import { fetchJournalEvents } from '../journal/api'
import { defaultJournalFilters } from '../journal/journalFilters'
import { isDelivered, isSameProduct, type ShopProduct } from './shopModels'

type RememberedPurchase = { product: ShopProduct; isPaid: boolean }

const keyOf = (playerId: string) => `beltwork.purchases.${playerId}`

/** For a browser that blocks the storage: until the page closes. */
const memory = new Map<string, readonly RememberedPurchase[]>()

const { deals, vip } = shopResponseSchema.shape

function parseProduct(value: unknown): ShopProduct | null {
  const { kind, deal, vip: vipOffer } = (value ?? {}) as Record<string, unknown>
  if (kind === 'deal') {
    const parsed = deals.element.safeParse(deal)
    return parsed.success ? { kind, deal: parsed.data } : null
  }
  const parsed = vip.unwrap().safeParse(vipOffer)
  return parsed.success ? { kind: 'vip', vip: parsed.data } : null
}

function read(playerId: string): readonly RememberedPurchase[] {
  const remembered = memory.get(playerId)
  if (remembered !== undefined) {
    return remembered
  }
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(keyOf(playerId)) ?? '[]')
    return (Array.isArray(stored) ? stored : []).flatMap((entry) => {
      const product = parseProduct(entry?.product)
      return product === null ? [] : [{ product, isPaid: entry.isPaid === true }]
    })
  } catch {
    return []
  }
}

function save(playerId: string, purchases: readonly RememberedPurchase[]): void {
  try {
    localStorage.setItem(keyOf(playerId), JSON.stringify(purchases))
    memory.delete(playerId)
  } catch {
    memory.set(playerId, purchases)
  }
}

function without(purchases: readonly RememberedPurchase[], product: ShopProduct) {
  return purchases.filter((purchase) => !isSameProduct(purchase.product, product))
}

/**
 * Remembers what the player is about to pay for. A payment can end long after its form was closed,
 * and the bought deal has then left the store, so only this browser still knows what was in it.
 */
export function rememberPurchase(playerId: string, product: ShopProduct): void {
  const purchases = read(playerId)
  // One that was paid already and is on its way stays paid.
  if (!purchases.some((purchase) => purchase.isPaid && isSameProduct(purchase.product, product))) {
    save(playerId, [...without(purchases, product), { product, isPaid: false }])
  }
}

export function markPurchasePaid(playerId: string, product: ShopProduct): void {
  save(playerId, [...without(read(playerId), product), { product, isPaid: true }])
}

/**
 * The remembered products that have reached the player, each only once. A deal also leaves the store
 * when its time ends, so one that was not paid on this page counts only when the journal has its
 * purchase.
 */
export async function takeDeliveredPurchases(
  playerId: string,
  shop: ShopResponse,
): Promise<ShopProduct[]> {
  const arrived = read(playerId).filter(({ product }) => isDelivered(product, shop))
  const isUnsure = ({ product, isPaid }: RememberedPurchase) => product.kind === 'deal' && !isPaid
  const receivedNames = arrived.some(isUnsure) ? await fetchReceivedPurchases() : []
  const delivered = arrived
    .filter(
      (purchase) =>
        !isUnsure(purchase) ||
        (purchase.product.kind === 'deal' &&
          receivedNames.some((text) => text.startsWith(`${dealName(purchase)} received.`))),
    )
    .map(({ product }) => product)

  // Read again: another load may have taken some while the journal was on its way.
  return delivered.filter((product) => {
    const purchases = read(playerId)
    const rest = without(purchases, product)
    if (rest.length === purchases.length) {
      return false
    }
    save(playerId, rest)
    return true
  })
}

function dealName({ product }: RememberedPurchase): string {
  return product.kind === 'deal' ? product.deal.name : ''
}

/** The texts of the journal, such as "Starter pack received. Thank you for supporting the game." */
async function fetchReceivedPurchases(): Promise<string[]> {
  try {
    const { events } = await fetchJournalEvents({
      ...defaultJournalFilters,
      eventTypes: ['shop.purchase.received.v1'],
    })
    return events.map(({ description }) => description)
  } catch {
    // The next load of the store asks again.
    return []
  }
}
