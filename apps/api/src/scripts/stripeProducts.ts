/**
 * `npm run stripe:products`: writes the products of `gameconfig/shop.json` to the Stripe account
 * of `STRIPE_PRODUCTS_KEY`, which needs write access to products and prices only. That key has a
 * name of its own because the live account is set up from a developer's machine, where the API
 * refuses a live `STRIPE_SECRET_KEY`.
 */
import { loadGameCatalog } from '@beltwork/game-config/loader'
import Stripe from 'stripe'
import { syncStripeProducts } from '../services/stripe-products.service.js'

const key = process.env.STRIPE_PRODUCTS_KEY
if (!key) {
  throw new Error('STRIPE_PRODUCTS_KEY is not set')
}
const report = await syncStripeProducts(new Stripe(key), await loadGameCatalog())
process.stdout.write(`${report.join('\n')}\n`)
