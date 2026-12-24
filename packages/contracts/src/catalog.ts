import { z } from 'zod'
import { notModifiedResponseSchema } from './common.js'
import type { RouteContract } from './route.js'

/** An id of `gameconfig/`: lowercase snake_case. */
export const catalogIdSchema = z.string().regex(/^[a-z][a-z0-9_]*$/)

/** The web client serves it from `/assets/icons/<family>/<icon>.png`. */
const catalogIconSchema = catalogIdSchema

const catalogTextSchema = z.string().min(1)

/** `raw` resources come from asteroids, the others are produced. */
const catalogResourceSchema = z.strictObject({
  id: catalogIdSchema,
  name: catalogTextSchema,
  icon: catalogIconSchema,
  tags: z.array(catalogIdSchema).min(1),
})

export type CatalogResource = z.infer<typeof catalogResourceSchema>

/** `enabled` is `false` for a type players may not build. */
const catalogBuildingSchema = z.strictObject({
  id: catalogIdSchema,
  name: catalogTextSchema,
  icon: catalogIconSchema,
  description: catalogTextSchema,
  max_level: z.int().positive(),
  enabled: z.boolean(),
})

export type CatalogBuilding = z.infer<typeof catalogBuildingSchema>

export const catalogBlueprintLineSchema = z.strictObject({
  resource_id: catalogIdSchema,
  amount: z.int().positive(),
})

export type CatalogBlueprintLine = z.infer<typeof catalogBlueprintLineSchema>

/**
 * `base_duration_sec` is the duration of one cycle before the building's speed is applied
 * (ADR-0006).
 */
const catalogBlueprintSchema = z.strictObject({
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
 * In the order of the config files. `default_price_tolerance_permille` is what a client applies to
 * a line's estimate to set its `limit_total_credits` (ADR-0009, section 3).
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
