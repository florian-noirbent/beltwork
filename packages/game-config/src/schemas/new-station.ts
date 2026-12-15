import { z } from 'zod'
import { idSchema, nonNegativeIntSchema, reportDuplicates } from './common.js'

/** One line of the starting inventory. */
export const startupResourceSchema = z.strictObject({
  resource_key: idSchema,
  amount: nonNegativeIntSchema,
})

/**
 * Schema of `gameconfig/new-station.json`: what a new player starts with. `startup_resources` is
 * the station's starting inventory, and `starting_credits` the starting grant that the treasury
 * pays into the player's wallet (ADR-0008, section 5), a whole number of credits.
 */
export const newStationConfigSchema = z
  .strictObject({
    startup_resources: z.array(startupResourceSchema),
    starting_credits: nonNegativeIntSchema,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.startup_resources.map((line) => line.resource_key),
      (index) => ['startup_resources', index, 'resource_key'],
      'resource key',
    )
  })

export type StartupResource = z.infer<typeof startupResourceSchema>
export type NewStationConfig = z.infer<typeof newStationConfigSchema>
