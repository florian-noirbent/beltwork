import { z } from 'zod'
import { idSchema, nonNegativeIntSchema, positiveIntSchema, reportDuplicates } from './common.js'

/** One line of the starting inventory. */
export const startupResourceSchema = z.strictObject({
  resource_key: idSchema,
  amount: nonNegativeIntSchema,
})

/**
 * One building that a new station starts with, built and idle at `level` in its slot (roadmap
 * decision D14). The reference rules check that `building_id` names a building that can reach
 * `level`, and that the startup buildings meet each other's prerequisites. The API checks at boot
 * that `slot_index` is one of the station's slots, whose count is part of the HTTP contract
 * (`STATION_SLOT_COUNT`), not of the config.
 */
export const startupBuildingSchema = z.strictObject({
  building_id: idSchema,
  slot_index: positiveIntSchema,
  level: positiveIntSchema,
})

/**
 * Schema of `gameconfig/new-station.json`: what a new player starts with. `startup_buildings` is
 * the station's pre-built core, each building built at its level in its slot; `startup_resources` is the
 * station's starting inventory; and `starting_credits` is the starting grant that the treasury
 * pays into the player's wallet (ADR-0008, section 5), a whole number of credits.
 */
export const newStationConfigSchema = z
  .strictObject({
    startup_buildings: z.array(startupBuildingSchema),
    startup_resources: z.array(startupResourceSchema),
    starting_credits: nonNegativeIntSchema,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.startup_buildings.map((building) => building.building_id),
      (index) => ['startup_buildings', index, 'building_id'],
      'building id',
    )
    reportDuplicates(
      ctx,
      config.startup_buildings.map((building) => String(building.slot_index)),
      (index) => ['startup_buildings', index, 'slot_index'],
      'slot index',
    )
    reportDuplicates(
      ctx,
      config.startup_resources.map((line) => line.resource_key),
      (index) => ['startup_resources', index, 'resource_key'],
      'resource key',
    )
  })

export type StartupBuilding = z.infer<typeof startupBuildingSchema>
export type StartupResource = z.infer<typeof startupResourceSchema>
export type NewStationConfig = z.infer<typeof newStationConfigSchema>
