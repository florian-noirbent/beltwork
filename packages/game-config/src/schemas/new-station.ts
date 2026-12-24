import { z } from 'zod'
import { idSchema, nonNegativeIntSchema, positiveIntSchema, reportDuplicates } from './common.js'

const startupResourceSchema = z.strictObject({
  resource_key: idSchema,
  amount: nonNegativeIntSchema,
})

/**
 * Built and idle at `level`. The API checks at boot that `slot_index` exists, since the slot count
 * is part of the HTTP contract (`STATION_SLOT_COUNT`).
 */
const startupBuildingSchema = z.strictObject({
  building_id: idSchema,
  slot_index: positiveIntSchema,
  level: positiveIntSchema,
})

/** `starting_credits` is the grant that the treasury pays into the wallet (ADR-0008, section 5). */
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
