import { z } from 'zod'
import { notModifiedResponseSchema } from './common.js'
import type { RouteContract } from './route.js'

/**
 * Identifier of a catalog entry, as written in `gameconfig/`: lowercase snake_case, such as
 * `metal_plates` or `fusion_reactor`. The same ids appear in station snapshots
 * (`resource_key`, `building_type`).
 */
export const catalogIdSchema = z.string().regex(/^[a-z][a-z0-9_]*$/)

/**
 * Asset id of the icon of a catalog entry, such as `res_metals`. The web client serves it from
 * `/assets/icons/<family>/<icon>.png`, where the family folder depends on the kind of entry.
 */
export const catalogIconSchema = catalogIdSchema

/** Display text of a catalog entry: a name or a description. */
export const catalogTextSchema = z.string().min(1)

/**
 * A resource of `gameconfig/resources.json`. `tags` are its categories: `raw` resources come
 * from asteroids, `component` and `advanced_component` resources are produced.
 */
export const catalogResourceSchema = z.strictObject({
  id: catalogIdSchema,
  name: catalogTextSchema,
  icon: catalogIconSchema,
  tags: z.array(catalogIdSchema).min(1),
})

export type CatalogResource = z.infer<typeof catalogResourceSchema>

/**
 * A building type of `gameconfig/buildings.json`. `enabled` is `false` for a type players may
 * not build.
 */
export const catalogBuildingSchema = z.strictObject({
  id: catalogIdSchema,
  name: catalogTextSchema,
  icon: catalogIconSchema,
  description: catalogTextSchema,
  max_level: z.int().positive(),
  enabled: z.boolean(),
})

export type CatalogBuilding = z.infer<typeof catalogBuildingSchema>

/** One input or output line of a blueprint: whole units of one resource per cycle. */
export const catalogBlueprintLineSchema = z.strictObject({
  resource_id: catalogIdSchema,
  amount: z.int().positive(),
})

export type CatalogBlueprintLine = z.infer<typeof catalogBlueprintLineSchema>

/**
 * A blueprint of `gameconfig/blueprints.json`: the recipe one factory cycle runs.
 *
 * - `building_id` is the building type that runs it, and `min_building_level` the lowest level of
 *   that building that may run it.
 * - `base_duration_sec` is the duration of one cycle before the building's speed is applied
 *   (ADR-0006).
 */
export const catalogBlueprintSchema = z.strictObject({
  id: catalogIdSchema,
  name: catalogTextSchema,
  icon: catalogIconSchema,
  description: catalogTextSchema,
  building_id: catalogIdSchema,
  min_building_level: z.int().positive(),
  inputs: z.array(catalogBlueprintLineSchema).min(1),
  outputs: z.array(catalogBlueprintLineSchema).min(1),
  base_duration_sec: z.number().positive(),
})

export type CatalogBlueprint = z.infer<typeof catalogBlueprintSchema>

/**
 * `GET /v1/catalog` body: the resources, building types and blueprints of the validated game
 * config, in the order of their config files. Every id a blueprint names is listed in the same
 * response, because the API validates the cross-file references at boot.
 *
 * `max_batch_cycles` is `global_rules.max_batch_cycles` of `gameconfig/blueprints.json`: the
 * largest `batch_count` that `PUT /v1/station/buildings/:buildingId/production` accepts.
 *
 * `default_price_tolerance_permille` is `default_price_tolerance_permille` of `gameconfig/hubs.json`:
 * the price tolerance, in thousandths, that a client applies by default to the estimate of a trade
 * line to set its `limit_total_credits` (ADR-0009, section 3).
 */
export const catalogResponseSchema = z.strictObject({
  resources: z.array(catalogResourceSchema),
  buildings: z.array(catalogBuildingSchema),
  blueprints: z.array(catalogBlueprintSchema),
  max_batch_cycles: z.int().positive(),
  default_price_tolerance_permille: z.int().nonnegative().lt(1000),
})

export type CatalogResponse = z.infer<typeof catalogResponseSchema>

export const catalogRoutes = {
  getCatalog: {
    method: 'GET',
    path: '/v1/catalog',
    summary:
      'Game catalog: resources, building types, blueprints, the largest batch and the default price tolerance, with an ETag. Answers 304 when If-None-Match holds the current tag.',
    responses: {
      200: catalogResponseSchema,
      304: notModifiedResponseSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
