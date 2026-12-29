import { z } from 'zod'
import {
  idSchema,
  nonNegativeIntSchema,
  positiveIntSchema,
  reportDuplicates,
  textSchema,
} from './common.js'

/** Stripe refuses a charge under 50 cents. */
const MIN_PRICE_CENTS = 50

const dealContentsSchema = z
  .strictObject({
    /** Paid by the treasury into the wallet. */
    credits: nonNegativeIntSchema,
    /** Added to the station's inventory, over its storage capacity if need be. */
    resources: z.array(z.strictObject({ resource_key: idSchema, amount: positiveIntSchema })),
  })
  .superRefine((contents, ctx) => {
    reportDuplicates(
      ctx,
      contents.resources.map((line) => line.resource_key),
      (index) => ['resources', index, 'resource_key'],
      'resource key',
    )
    if (contents.credits === 0 && contents.resources.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'must hold credits or resources' })
    }
  })

const productShape = {
  /** Also the lookup key of the product's price in Stripe. */
  id: idSchema,
  name: textSchema,
  /** Taxes included. */
  price_cents: z.number().int().min(MIN_PRICE_CENTS),
  /** The ISO 4217 code in lower case, for a currency with cents. */
  currency: z.enum(['usd', 'eur']),
} as const

const speedMultiplierSchema = z.number().min(1)

/** The monthly subscription. */
const vipSchema = z.strictObject({
  ...productShape,
  /** What the store lists. Keep it in step with the numbers below. */
  perks: z.array(textSchema).min(1),
  /** Divides the time of a construction or an upgrade that starts during VIP. */
  build_speed_multiplier: speedMultiplierSchema,
  /** For the flights of rigs and freighters that leave during VIP. */
  ship_speed_multiplier: speedMultiplierSchema,
  /** Stripe charges a renewal about an hour after the period ends: VIP goes on for this long. */
  renewal_grace_hours: positiveIntSchema,
  /** The constructions and upgrades that may wait behind the running one. */
  waiting_builds: nonNegativeIntSchema,
  /** The mining trips that may wait for each rig of the docks. */
  waiting_trips_per_rig: nonNegativeIntSchema,
})

/** A deal that a player can buy once, for real money (ADR-0016). */
const shopDealSchema = z.strictObject({
  ...productShape,
  description: textSchema,
  /** The objective of `objectives.json` that makes the deal available. */
  unlock_objective_id: idSchema,
  /** From the moment the player first sees the deal. It never comes back. */
  offer_duration_minutes: positiveIntSchema,
  contents: dealContentsSchema,
})

export const shopConfigSchema = z
  .strictObject({ vip: vipSchema, deals: z.array(shopDealSchema) })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      [config.vip.id, ...config.deals.map((deal) => deal.id)],
      (index) => (index === 0 ? ['vip', 'id'] : ['deals', index - 1, 'id']),
      'product id',
    )
  })

export type ShopDeal = z.infer<typeof shopDealSchema>
