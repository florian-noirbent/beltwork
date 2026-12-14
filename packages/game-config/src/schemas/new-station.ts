import { z } from 'zod'
import { idSchema, nonNegativeIntSchema, reportDuplicates } from './common.js'

/** One line of the starting inventory. */
export const startupResourceSchema = z.strictObject({
  resource_key: idSchema,
  amount: nonNegativeIntSchema,
})

/** Schema of `gameconfig/new-station.json`: what a newly created station starts with. */
export const newStationConfigSchema = z
  .strictObject({
    startup_resources: z.array(startupResourceSchema),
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
