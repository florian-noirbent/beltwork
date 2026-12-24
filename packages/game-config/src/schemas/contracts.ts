import { z } from 'zod'
import { idSchema, positiveIntSchema, reportDuplicates, textSchema } from './common.js'
import type { WorldBoundsConfig } from './map.js'

/**
 * `gameconfig/contracts.json`: the delivery contracts of Mars and the Moon and the Aldrin Cycler
 * that collects them (ADR-0011, section 3; roadmap `P6-14`).
 *
 * The functions of this file read the config and compute nothing that a game rule decides: the
 * controller, the paths and the meetings are rules of `@beltwork/domain` (`P6-15`), which this
 * package may not import. They exist so that the schema and the reference rules can bound the
 * config, and `apps/api/src/game-config-contracts.test.ts` checks that they agree with the domain.
 */

/** Thousandths in one whole: every `_permille` value of the file is a whole number of them. */
export const PERMILLE = 1000

/**
 * The length of a contract week in milliseconds: seven days (ADR-0011, section 2). It is a rule,
 * not a config value; the domain's `WEEK_MS` is the same number, which a test in `apps/api` checks.
 */
export const CONTRACT_WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Milliseconds in one minute: speeds in the config are per minute. */
const MS_PER_MINUTE = 60_000

/** Lowest `target_fill_permille`: the owner's "most of the week" (decision D27). */
export const MIN_TARGET_FILL_PERMILLE = 500

/**
 * Highest `target_fill_permille`. It keeps the target band at least a tenth of the week wide, so
 * that a whole reward lies on target (ADR-0011, section 5, as found by `P6-15`).
 */
export const MAX_TARGET_FILL_PERMILLE = 900

/**
 * One template: a resource that an issuing hub requests every week. Its contract of a week has
 * exactly one predecessor, the contract of the week before of the same hub and resource.
 */
export const contractTemplateSchema = z.strictObject({
  /** Resource id from `resources.json`, with the tag `advanced_component`. */
  resource_id: idSchema,
  /** The credits one contract can pay per daily active player (the roadmap's "base value"). */
  base_budget_credits: positiveIntSchema,
  /** The reward per unit of the template's first contract. It lies in the price range. */
  seed_price_credits: positiveIntSchema,
})

/** An issuing hub (Mars or the Moon runs it) and the templates it opens every week. */
export const contractIssuerSchema = z
  .strictObject({
    /** Hub id from `hubs.json`. Its contract account pays the rewards. */
    hub_id: idSchema,
    templates: z.array(contractTemplateSchema).min(1, 'must list at least one template'),
  })
  .superRefine((issuer, ctx) => {
    reportDuplicates(
      ctx,
      issuer.templates.map((template) => template.resource_id),
      (index) => ['templates', index, 'resource_id'],
      'template resource',
    )
  })

/** The Aldrin Cycler of every contract week. Its speed and path length follow from the map. */
export const cyclerConfigSchema = z.strictObject({
  /** With a week's `opens_at`, it seeds the random path of that week. */
  seed: textSchema,
  /** The part at each end of a map side where the cycler neither enters nor leaves, in `[0, 500)`. */
  edge_margin_permille: z
    .number()
    .int()
    .min(0)
    .lt(PERMILLE / 2, 'must be below 500'),
})

/**
 * The optional target range of the weekly ratio of sinks to faucets, in thousandths (ADR-0008,
 * amendment of 2026-12-15). The harness and the final balance pass measure it; no rule enforces it.
 */
export const sinkFaucetTargetSchema = z
  .strictObject({
    min_permille: positiveIntSchema,
    max_permille: positiveIntSchema,
  })
  .superRefine((target, ctx) => {
    if (target.min_permille > target.max_permille) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_permille'],
        message: 'must be at least min_permille',
      })
    }
  })

/** Schema of `gameconfig/contracts.json`. Cross-file rules live in `rules/contracts.ts`. */
export const contractsConfigSchema = z
  .strictObject({
    /** Lowest reward per unit, in thousandths of the reference value. Decided by the owner: 500. */
    min_price_permille: positiveIntSchema,
    /** Highest reward per unit, in thousandths of the reference value. Decided by the owner: 2000. */
    max_price_permille: positiveIntSchema,
    /** The part of the week after which a contract should be full. */
    target_fill_permille: z
      .number()
      .int()
      .min(MIN_TARGET_FILL_PERMILLE, `must be at least ${String(MIN_TARGET_FILL_PERMILLE)}`)
      .max(MAX_TARGET_FILL_PERMILLE, `must be at most ${String(MAX_TARGET_FILL_PERMILLE)}`),
    /** The largest factor, in thousandths, by which the reward rises in one week. Above 1000. */
    max_step_permille: z
      .number()
      .int()
      .gt(PERMILLE, `must be greater than ${String(PERMILLE)}`),
    /** The floor under the count of daily active players. */
    min_daily_active_players: positiveIntSchema,
    /** The Trade Dock level from which a station may deliver. */
    min_trade_dock_level: positiveIntSchema,
    cycler: cyclerConfigSchema,
    sink_faucet_target: sinkFaucetTargetSchema.optional(),
    issuers: z.array(contractIssuerSchema).min(1, 'must list at least one issuing hub'),
  })
  .superRefine((config, ctx) => {
    if (config.min_price_permille > config.max_price_permille) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_price_permille'],
        message: 'must be at least min_price_permille',
      })
    }
    reportDuplicates(
      ctx,
      config.issuers.map((issuer) => issuer.hub_id),
      (index) => ['issuers', index, 'hub_id'],
      'issuing hub',
    )
  })

export type ContractTemplate = z.infer<typeof contractTemplateSchema>
export type ContractIssuer = z.infer<typeof contractIssuerSchema>
export type CyclerConfig = z.infer<typeof cyclerConfigSchema>
export type SinkFaucetTarget = z.infer<typeof sinkFaucetTargetSchema>
export type ContractsConfig = z.infer<typeof contractsConfigSchema>

/** The rewards a template's contracts may pay per unit, in whole credits. */
export type TemplatePriceRange = {
  /** `p_min = ceil(reference * min_price_permille / 1000)`. */
  readonly minCredits: number
  /** `p_max = floor(reference * max_price_permille / 1000)`. */
  readonly maxCredits: number
}

/**
 * The price range of a template (ADR-0011, section 3): 1,500 to 6,000 credits for a reference value
 * of 3,000 and the owner's bounds of 500 and 2000. The domain's `contractPriceRange` is the rule;
 * this copy lets the config be checked.
 *
 * @param referenceCredits The `base_value_credits` of the template's resource.
 * @param config The price bounds of `contracts.json`.
 * @returns The range in whole credits. Empty (`minCredits > maxCredits`) only for bounds that the
 *   schema refuses or a reference value too small to hold a whole price.
 */
export function templatePriceRange(
  referenceCredits: number,
  config: Readonly<Pick<ContractsConfig, 'min_price_permille' | 'max_price_permille'>>,
): TemplatePriceRange {
  // Both products are whole numbers far below 2^53, so the divisions round exactly.
  return {
    minCredits: Math.ceil((referenceCredits * config.min_price_permille) / PERMILLE),
    maxCredits: Math.floor((referenceCredits * config.max_price_permille) / PERMILLE),
  }
}

/**
 * The fewest units the smallest contract must ask for so that a whole demand lies in the target
 * band: `ceil(1000 / (1000 - target_fill_permille))`, 7 for a target of 850 (ADR-0011, section 5).
 *
 * @param targetFillPermille `target_fill_permille`, below 1000.
 * @returns A whole number of units, at least 2.
 */
export function minUnitsInTargetBand(targetFillPermille: number): number {
  return Math.ceil(PERMILLE / (PERMILLE - targetFillPermille))
}

/**
 * The shortest and the longest path a cycler can fly on a map, and so its lowest and highest
 * speed. A path joins a point of one side to a point of the opposite side, each at a fraction in
 * `[m, 1 - m)` of its side, with `m = edge_margin_permille / 1000` (ADR-0011, section 2).
 */
export type CyclerPathExtremes = {
  /** The width or the height of the map, whichever is smaller: a path straight across. */
  readonly shortestUnits: number
  /**
   * The longest diagonal between two opposite sides with the margins: the bound that the longest
   * paths approach. No path is longer.
   */
  readonly longestUnits: number
  /** `shortestUnits` over the week, in units per minute. */
  readonly lowestSpeedUnitsPerMin: number
  /** `longestUnits` over the week, in units per minute. No cycler is faster. */
  readonly highestSpeedUnitsPerMin: number
}

/**
 * The extremes of a cycler's path and speed on a map. A length is the square root of the sum of
 * the squares, as in the domain's `portableDistanceUnits`.
 *
 * @param bounds `world_bounds` of `map.json`.
 * @param edgeMarginPermille `cycler.edge_margin_permille`, in `[0, 500)`.
 * @returns The shortest and longest path in map units, and the matching speeds.
 */
export function cyclerPathExtremes(
  bounds: Readonly<WorldBoundsConfig>,
  edgeMarginPermille: number,
): CyclerPathExtremes {
  const width = bounds.max_x - bounds.min_x
  const height = bounds.max_y - bounds.min_y
  // The part of a side that an entry or an exit point may lie on.
  const usable = 1 - (2 * edgeMarginPermille) / PERMILLE
  const across = (span: number, side: number) =>
    Math.sqrt(span * span + side * usable * side * usable)
  const shortestUnits = Math.min(width, height)
  const longestUnits = Math.max(across(width, height), across(height, width))
  const weekMinutes = CONTRACT_WEEK_MS / MS_PER_MINUTE
  return {
    shortestUnits,
    longestUnits,
    lowestSpeedUnitsPerMin: shortestUnits / weekMinutes,
    highestSpeedUnitsPerMin: longestUnits / weekMinutes,
  }
}

/**
 * What the contracts can pay in one week per daily active player: the sum of every template's
 * `base_budget_credits`. The credits the contracts issue in a week never exceed it times the
 * average number of daily active players (raised to `min_daily_active_players`).
 *
 * @param config `contracts.json`.
 * @returns Whole credits.
 */
export function weeklyBudgetPerDailyActivePlayer(config: {
  readonly issuers: ReadonlyArray<{
    readonly templates: ReadonlyArray<Readonly<Pick<ContractTemplate, 'base_budget_credits'>>>
  }>
}): number {
  return config.issuers
    .flatMap((issuer) => issuer.templates)
    .reduce((sum, template) => sum + template.base_budget_credits, 0)
}
