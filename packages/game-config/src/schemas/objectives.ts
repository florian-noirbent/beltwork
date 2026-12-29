import { z } from 'zod'
import { idSchema, reportDuplicates, textSchema } from './common.js'

/**
 * The objectives of the guided first session. They are a guide, not a gate: nothing in the game
 * waits for one. Contracts are late game, so no objective may name one ({@link CONTRACT_TERMS}).
 * The steps to the contracts are a second list, which the shell shows once the first is done.
 */

/** The journal entry `station.mining.rig.arrived.v1`. */
const rigReachesAsteroidGoalSchema = z.strictObject({
  kind: z.literal('rig_reaches_asteroid'),
})

/**
 * The journal entry `station.building.construction.completed.v1`. A reference rule keeps this off
 * the startup buildings, which are never constructed.
 */
const buildingBuiltGoalSchema = z.strictObject({
  kind: z.literal('building_built'),
  building_id: idSchema,
})

/** The journal entry `station.building.upgrade.finalize.v1`. */
const buildingUpgradedGoalSchema = z.strictObject({
  kind: z.literal('building_upgraded'),
  /** Any building when absent. */
  building_id: idSchema.optional(),
  /** Level 1 is a construction, not an upgrade. */
  level: z.number().int().min(2, 'must be at least 2: level 1 is a construction'),
})

/**
 * The journal entry `station.factory.first_cycle.finished.v1` or, for a batch of one cycle,
 * `station.factory.batch.finished.v1`, so any job counts, continuous or batch.
 */
const blueprintProducedGoalSchema = z.strictObject({
  kind: z.literal('blueprint_produced'),
  blueprint_id: idSchema,
})

/**
 * The journal entry `station.trade.trip.arrived.v1` with more than zero credits released, so a trip
 * that only buys does not count.
 */
const hubSaleGoalSchema = z.strictObject({
  kind: z.literal('hub_sale'),
})

/** Each kind names the journal event types that complete it. */
const objectiveGoalSchema = z.discriminatedUnion('kind', [
  rigReachesAsteroidGoalSchema,
  buildingBuiltGoalSchema,
  buildingUpgradedGoalSchema,
  blueprintProducedGoalSchema,
  hubSaleGoalSchema,
])

/** The first session never leads to a contract. */
export const CONTRACT_TERMS = /\b(contracts?|deliver(y|ies|s|ed|ing)?|cyclers?)\b/i

const objectiveTextSchema = textSchema.refine(
  (value) => !CONTRACT_TERMS.test(value),
  'must not refer to a contract, a delivery or the cycler: contracts are late game (decision D30)',
)

const objectiveDefinitionSchema = z.strictObject({
  id: idSchema,
  title: objectiveTextSchema,
  hint: objectiveTextSchema,
  goal: objectiveGoalSchema,
})

const contractStepDefinitionSchema = objectiveDefinitionSchema.extend({
  title: textSchema,
  hint: textSchema,
})

export const objectivesConfigSchema = z
  .strictObject({
    objectives: z.array(objectiveDefinitionSchema).min(1, 'must list at least one objective'),
    /** The last one opens the contracts, which a reference rule checks. */
    contract_steps: z.array(contractStepDefinitionSchema).min(1, 'must list at least one step'),
  })
  .superRefine((config, ctx) => {
    for (const list of ['objectives', 'contract_steps'] as const) {
      reportDuplicates(
        ctx,
        config[list].map((objective) => objective.id),
        (index) => [list, index, 'id'],
        'objective id',
      )
    }
  })
export type ObjectiveGoal = z.infer<typeof objectiveGoalSchema>
export type ObjectiveDefinition = z.infer<typeof objectiveDefinitionSchema>
