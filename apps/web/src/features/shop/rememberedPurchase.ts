import { shopResponseSchema, type ShopResponse } from '@beltwork/contracts'
import { isDelivered, type ShopProduct } from './shopModels'

type RememberedPurchase = { product: ShopProduct; isPaid: boolean }

const keyOf = (playerId: string) => `beltwork.purchase.${playerId}`

/** For a browser that blocks the storage: until the page closes. */
const memory = new Map<string, RememberedPurchase>()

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

function read(playerId: string): RememberedPurchase | null {
  const remembered = memory.get(playerId)
  if (remembered !== undefined) {
    return remembered
  }
  try {
    const stored = JSON.parse(localStorage.getItem(keyOf(playerId)) ?? 'null')
    const product = parseProduct(stored?.product)
    return product && { product, isPaid: stored.isPaid === true }
  } catch {
    return null
  }
}

function save(playerId: string, purchase: RememberedPurchase): void {
  try {
    localStorage.setItem(keyOf(playerId), JSON.stringify(purchase))
    memory.delete(playerId)
  } catch {
    memory.set(playerId, purchase)
  }
}

/**
 * Remembers what the player is about to pay for. A payment can end long after its form was closed,
 * and the bought deal has then left the store, so only this browser still knows what was in it.
 */
export function rememberPurchase(playerId: string, product: ShopProduct): void {
  save(playerId, { product, isPaid: false })
}

export function markPurchasePaid(playerId: string): void {
  const purchase = read(playerId)
  if (purchase !== null) {
    save(playerId, { ...purchase, isPaid: true })
  }
}

/**
 * The remembered product once it has reached the player, and only once. A deal also leaves the store
 * when its time ends, so it counts only when it was paid here or when the journal told of a purchase.
 */
export function takeDeliveredPurchase(
  playerId: string,
  shop: ShopResponse,
  hasReceivedPurchase: boolean,
): ShopProduct | null {
  const purchase = read(playerId)
  if (purchase === null || !isDelivered(purchase.product, shop)) {
    return null
  }
  if (purchase.product.kind === 'deal' && !purchase.isPaid && !hasReceivedPurchase) {
    return null
  }
  forgetPurchase(playerId)
  return purchase.product
}

function forgetPurchase(playerId: string): void {
  memory.delete(playerId)
  try {
    localStorage.removeItem(keyOf(playerId))
  } catch {
    // Nothing was stored.
  }
}
