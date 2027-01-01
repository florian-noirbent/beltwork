import { z } from 'zod'
import { idSchema, positiveIntSchema, reportDuplicates, textSchema } from './common.js'
import type { WorldBoundsConfig } from './map.js'

/**
 * The delivery contracts (ADR-0011, section 3). The functions here only bound the config. The rules
 * are in `@beltwork/domain`, which this package may not import, and
 * `apps/api/src/game-config-contracts.test.ts` checks that they agree.
 */

const PERMILLE = 1000

export const CONTRACT_WEEK_MS = 7 * 24 * 60 * 60 * 1000

const MS_PER_MINUTE = 60_000

export const MIN_TARGET_FILL_PERMILLE = 500

/** Keeps the target band wide enough for a whole reward to lie on target (ADR-0011, section 5). */
export const MAX_TARGET_FILL_PERMILLE = 900

/** A resource that an issuing hub requests when its turn comes. */
const contractTemplateSchema = z.strictObject({
  /** A resource with the tag `advanced_component`. */
  resource_id: idSchema,
  /** Per daily active player. */
  base_budget_credits: positiveIntSchema,
  /** The reward per unit of the first contract, within the price range. */
  seed_price_credits: positiveIntSchema,
})

/** A player earns one point per credit that a contract pays, with the operator of the issuing hub (ADR-0022). */
const reputationConfigSchema = z.strictObject({
  /** What one point adds to the player's score on the leaderboard. */
  score_per_point: positiveIntSchema,
  /** The part of a contract's contributors that gets the bonus when the week closes. */
  bonus_top_permille: positiveIntSchema.max(PERMILLE, `must be at most ${String(PERMILLE)}`),
  /** In thousandths of the points they earned with the contract. */
  bonus_permille: positiveIntSchema,
})

const contractIssuerSchema = z
  .strictObject({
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

const cyclerConfigSchema = z.strictObject({
  /** With a week's `opens_at`, it seeds the path of that week. */
  seed: textSchema,
  /** The part at each end of a side where the cycler neither enters nor leaves, in `[0, 500)`. */
  edge_margin_permille: z
    .number()
    .int()
    .min(0)
    .lt(PERMILLE / 2, 'must be below 500'),
})

/**
 * The target ratio of sinks to faucets, in thousandths (ADR-0008). Only the harness measures it.
 */
const sinkFaucetTargetSchema = z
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

/** Cross-file rules live in `rules/contracts.ts`. */
export const contractsConfigSchema = z
  .strictObject({
    /** In thousandths of the reference value. */
    min_price_permille: positiveIntSchema,
    /** In thousandths of the reference value. */
    max_price_permille: positiveIntSchema,
    /** The part of the week after which a contract should be full. */
    target_fill_permille: z
      .number()
      .int()
      .min(MIN_TARGET_FILL_PERMILLE, `must be at least ${String(MIN_TARGET_FILL_PERMILLE)}`)
      .max(MAX_TARGET_FILL_PERMILLE, `must be at most ${String(MAX_TARGET_FILL_PERMILLE)}`),
    /** The largest weekly rise of the reward, above 1000. */
    max_step_permille: z
      .number()
      .int()
      .gt(PERMILLE, `must be greater than ${String(PERMILLE)}`),
    /** A floor under the counted players. */
    min_daily_active_players: positiveIntSchema,
    /** The level from which a station may deliver. */
    min_trade_dock_level: positiveIntSchema,
    cycler: cyclerConfigSchema,
    reputation: reputationConfigSchema,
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
type ContractsConfig = z.infer<typeof contractsConfigSchema>

/** Per unit, in whole credits. */
type TemplatePriceRange = {
  /** `ceil(reference * min_price_permille / 1000)` */
  readonly minCredits: number
  /** `floor(reference * max_price_permille / 1000)` */
  readonly maxCredits: number
}

/** A copy of the domain's `contractPriceRange` that lets the config be checked. */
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

/** `ceil(1000 / (1000 - target_fill_permille))` (ADR-0011, section 5). */
export function minUnitsInTargetBand(targetFillPermille: number): number {
  return Math.ceil(PERMILLE / (PERMILLE - targetFillPermille))
}

/** The shortest and the longest path a cycler can fly on a map (ADR-0011, section 2). */
type CyclerPathExtremes = {
  /** A path straight across the shorter side. */
  readonly shortestUnits: number
  /** The longest diagonal between two opposite sides, with the margins. */
  readonly longestUnits: number
  readonly lowestSpeedUnitsPerMin: number
  readonly highestSpeedUnitsPerMin: number
}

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
 * The most the contracts pay in an average week per daily active player: the templates take turns,
 * one a week.
 */
export function weeklyBudgetPerDailyActivePlayer(config: {
  readonly issuers: ReadonlyArray<{
    readonly templates: ReadonlyArray<Readonly<Pick<ContractTemplate, 'base_budget_credits'>>>
  }>
}): number {
  const budgets = config.issuers.flatMap((issuer) =>
    issuer.templates.map((template) => template.base_budget_credits),
  )
  return budgets.reduce((sum, budget) => sum + budget, 0) / budgets.length
}
