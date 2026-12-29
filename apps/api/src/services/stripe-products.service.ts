import type { GameCatalog } from '@beltwork/game-config'
import Stripe from 'stripe'

/** Stripe's tax categories for video games, for keeps and for the time of a subscription. */
const TAX_CODES = { once: 'txcd_10201000', monthly: 'txcd_10201004' } as const

type Product = {
  id: string
  name: string
  description: string
  price_cents: number
  currency: string
  billing: keyof typeof TAX_CODES
}

/**
 * Creates or updates in Stripe the products of `shop.json`, each with one active price whose lookup
 * key is the product's id. A price never changes in Stripe, so a new amount makes a new price that
 * takes over the key; running subscriptions keep theirs. Idempotent.
 */
export async function syncStripeProducts(stripe: Stripe, catalog: GameCatalog): Promise<string[]> {
  const { vip, deals } = catalog.config.shop
  const products: Product[] = [
    { ...vip, description: vip.perks.join(', '), billing: 'monthly' },
    ...deals.map((deal) => ({ ...deal, billing: 'once' as const })),
  ]
  const report: string[] = []
  for (const product of products) {
    const productId = await syncProduct(stripe, product)
    const priceId = await syncPrice(stripe, product, productId)
    report.push(
      `${product.id}: ${product.price_cents} ${product.currency} ${product.billing}, ${priceId}`,
    )
  }
  return report
}

async function syncProduct(stripe: Stripe, product: Product): Promise<string> {
  const id = `beltwork_${product.id}`
  const fields = {
    name: product.name,
    description: product.description,
    tax_code: TAX_CODES[product.billing],
  }
  try {
    await stripe.products.update(id, fields)
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeError) || error.code !== 'resource_missing') {
      throw error
    }
    await stripe.products.create({ id, ...fields })
  }
  return id
}

async function syncPrice(stripe: Stripe, product: Product, productId: string): Promise<string> {
  const { data } = await stripe.prices.list({ lookup_keys: [product.id], active: true })
  const current = data[0]
  if (current?.unit_amount === product.price_cents && current.currency === product.currency) {
    return current.id
  }
  const created = await stripe.prices.create({
    product: productId,
    unit_amount: product.price_cents,
    currency: product.currency,
    tax_behavior: 'inclusive',
    lookup_key: product.id,
    transfer_lookup_key: true,
    ...(product.billing === 'monthly' ? { recurring: { interval: 'month' as const } } : {}),
  })
  if (current !== undefined) {
    await stripe.prices.update(current.id, { active: false })
  }
  return created.id
}
