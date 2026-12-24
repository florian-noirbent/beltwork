import { z } from 'zod'
import { idSchema, reportDuplicates, textSchema } from './common.js'

/**
 * `gameconfig/objectives.json`: the objectives of the guided first session (roadmap item `P8-01`).
 *
 * The list is a guide, not a gate: the shell shows it, and an objective is done once the player's
 * journal holds an entry that its goal names. Nothing in the game waits for an objective, and the
 * order of the file is only the order in which the shell suggests them.
 *
 * Contracts are late game (decision D30): the first session leads to station upgrades, with a sale
 * at a hub as the way to turn a surplus into credits. So no goal kind refers to a contract or a
 * delivery, the text of an objective may not name one ({@link CONTRACT_TERMS}), and a reference
 * rule keeps an objective on the Trade Dock below the level that opens contracts.
 */

/** A mining rig reached its asteroid: the journal entry `station.mining.rig.arrived.v1`. */
export const rigReachesAsteroidGoalSchema = z.strictObject({
  kind: z.literal('rig_reaches_asteroid'),
})

/**
 * A building of `building_id` finished its construction: the journal entry
 * `station.building.construction.completed.v1`. A reference rule keeps this off the startup
 * buildings of `new-station.json`, which a station never constructs.
 */
export const buildingBuiltGoalSchema = z.strictObject({
  kind: z.literal('building_built'),
  /** Building id from `buildings.json`. */
  building_id: idSchema,
})

/**
 * A building finished an upgrade to `level` or higher: the journal entry
 * `station.building.upgrade.finalize.v1`. Without `building_id`, any building counts.
 */
export const buildingUpgradedGoalSchema = z.strictObject({
  kind: z.literal('building_upgraded'),
  /** Building id from `buildings.json`. Optional: any building when absent. */
  building_id: idSchema.optional(),
  /** The level the upgrade reaches, at least 2: level 1 is a construction, not an upgrade. */
  level: z.number().int().min(2, 'must be at least 2: level 1 is a construction'),
})

/**
 * A factory job of `blueprint_id` in batch mode ran its last cycle: the journal entry
 * `station.factory.batch.finished.v1`. A continuous job writes no such entry, so the hint of the
 * objective tells the player to run a batch.
 */
export const factoryBatchFinishedGoalSchema = z.strictObject({
  kind: z.literal('factory_batch_finished'),
  /** Blueprint id from `blueprints.json`. */
  blueprint_id: idSchema,
})

/**
 * A freighter reached a hub and moved sale proceeds to the wallet: the journal entry
 * `station.trade.trip.arrived.v1` with more than zero credits released. A trip that only buys
 * releases nothing, so it does not count.
 */
export const hubSaleGoalSchema = z.strictObject({
  kind: z.literal('hub_sale'),
})

/** What completes an objective. Each kind names one journal event type and how to match it. */
export const objectiveGoalSchema = z.discriminatedUnion('kind', [
  rigReachesAsteroidGoalSchema,
  buildingBuiltGoalSchema,
  buildingUpgradedGoalSchema,
  factoryBatchFinishedGoalSchema,
  hubSaleGoalSchema,
])

/**
 * Words that an objective's text may not contain, matched as whole words in any case: the first
 * session never leads to a contract (decision D30). They cover the contracts, the deliveries to
 * them and the Aldrin Cycler that collects the deliveries.
 */
export const CONTRACT_TERMS = /\b(contracts?|deliver(y|ies|s|ed|ing)?|cyclers?)\b/i

/** Display text of an objective that names no contract ({@link CONTRACT_TERMS}). */
const objectiveTextSchema = textSchema.refine(
  (value) => !CONTRACT_TERMS.test(value),
  'must not refer to a contract, a delivery or the cycler: contracts are late game (decision D30)',
)

/** One objective of the guided first session. */
export const objectiveDefinitionSchema = z.strictObject({
  /** Stable id: the web client and the API key the objective by it. */
  id: idSchema,
  /** What the player should do, in a few words. */
  title: objectiveTextSchema,
  /** How to do it with what the web client shows: the page, the panel and the button. */
  hint: objectiveTextSchema,
  goal: objectiveGoalSchema,
})

/** Schema of `gameconfig/objectives.json`. Cross-file rules live in `rules/objectives.ts`. */
export const objectivesConfigSchema = z
  .strictObject({
    /** In the order the shell suggests them. */
    objectives: z.array(objectiveDefinitionSchema).min(1, 'must list at least one objective'),
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.objectives.map((objective) => objective.id),
      (index) => ['objectives', index, 'id'],
      'objective id',
    )
  })

export type RigReachesAsteroidGoal = z.infer<typeof rigReachesAsteroidGoalSchema>
export type BuildingBuiltGoal = z.infer<typeof buildingBuiltGoalSchema>
export type BuildingUpgradedGoal = z.infer<typeof buildingUpgradedGoalSchema>
export type FactoryBatchFinishedGoal = z.infer<typeof factoryBatchFinishedGoalSchema>
export type HubSaleGoal = z.infer<typeof hubSaleGoalSchema>
export type ObjectiveGoal = z.infer<typeof objectiveGoalSchema>
export type ObjectiveDefinition = z.infer<typeof objectiveDefinitionSchema>
export type ObjectivesConfig = z.infer<typeof objectivesConfigSchema>
