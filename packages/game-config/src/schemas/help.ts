import { z } from 'zod'
import { idSchema, positiveIntSchema, reportDuplicates } from './common.js'

/** What a help crate for a station of one rank (`station_tiers` of `buildings.json`) may hold. */
const helpCrateSchema = z
  .strictObject({
    tier: positiveIntSchema,
    /** A resource counts at its `base_value_credits`. */
    min_value_credits: positiveIntSchema,
    /** Inclusive. The amounts are then rounded to whole units. */
    max_value_credits: positiveIntSchema,
    resource_keys: z.array(idSchema).min(1),
  })
  .superRefine((crate, ctx) => {
    reportDuplicates(ctx, crate.resource_keys, (index) => ['resource_keys', index], 'resource key')
    if (crate.max_value_credits < crate.min_value_credits) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_value_credits'],
        message: 'must be at least min_value_credits',
      })
    }
  })

/** The help crates that players send each other (ADR-0023). Cross-file rules live in `rules/help.ts`. */
export const helpConfigSchema = z
  .strictObject({
    /** Requests that a player may make a day. One that nobody answers counts, a withdrawn one not. */
    requests_per_day: positiveIntSchema,
    /** When the day of every player starts. */
    reset_hour_utc: z.number().int().min(0).max(23),
    /** A request that nobody answers for so long expires. */
    request_open_hours: positiveIntSchema,
    /** The crates that a player picks one of. */
    options: positiveIntSchema,
    /** The kinds of goods in a crate, which share its value equally. */
    resources_per_crate: positiveIntSchema,
    /** The belt reputation of the sender, in thousandths of the value of the crate. */
    reputation_permille: positiveIntSchema,
    /** One entry per station tier, in order. */
    crates: z.array(helpCrateSchema).min(1),
  })
  .superRefine((config, ctx) => {
    config.crates.forEach((crate, index) => {
      if (crate.tier !== index + 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['crates', index, 'tier'],
          message: `must be ${String(index + 1)}: the crates follow the station tiers`,
        })
      }
      const kinds = crate.resource_keys.length
      if (combinations(kinds, config.resources_per_crate) < config.options) {
        ctx.addIssue({
          code: 'custom',
          path: ['crates', index, 'resource_keys'],
          message: `${String(kinds)} resources do not make ${String(config.options)} different crates of ${String(config.resources_per_crate)}`,
        })
      }
    })
  })

/** The ways to choose `size` of `count` things. */
function combinations(count: number, size: number): number {
  let ways = 1
  for (let chosen = 0; chosen < size; chosen += 1) {
    ways = (ways * (count - chosen)) / (chosen + 1)
  }
  return ways
}

export type HelpConfig = z.infer<typeof helpConfigSchema>
