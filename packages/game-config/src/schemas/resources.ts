import { z } from 'zod'
import {
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  nonNegativeNumberSchema,
  positiveNumberSchema,
  reportDuplicates,
  textSchema,
} from './common.js'

/** Category tags of a resource. `raw` resources come from asteroids, the others are produced. */
export const resourceTagSchema = z.enum(['raw', 'component', 'advanced_component'])

export const resourceDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  tags: z.array(resourceTagSchema).min(1, 'must list at least one tag'),
  base_mass_kg: positiveNumberSchema,
  base_volume_m3: positiveNumberSchema,
  /** Reference price only. There is no market yet. */
  base_value_credits: nonNegativeNumberSchema,
})

/** How inventory capacity is measured. Descriptive: capacity is not simulated yet. */
export const inventoryModelSchema = z.strictObject({
  primary_capacity_metric: z.enum(['volume_m3', 'mass_kg']),
  secondary_metric: z.enum(['volume_m3', 'mass_kg']),
  model: z.literal('list_quantity'),
})

/** Schema of `gameconfig/resources.json`: the item and resource catalog. */
export const resourcesConfigSchema = z
  .strictObject({
    inventory_model: inventoryModelSchema,
    resources: z.array(resourceDefinitionSchema).min(1, 'must define at least one resource'),
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.resources.map((resource) => resource.id),
      (index) => ['resources', index, 'id'],
      'resource id',
    )
    config.resources.forEach((resource, resourceIndex) => {
      reportDuplicates(
        ctx,
        resource.tags,
        (index) => ['resources', resourceIndex, 'tags', index],
        'tag',
      )
    })
    if (
      config.inventory_model.primary_capacity_metric === config.inventory_model.secondary_metric
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['inventory_model', 'secondary_metric'],
        message: 'must differ from primary_capacity_metric',
      })
    }
  })

export type ResourceTag = z.infer<typeof resourceTagSchema>
export type ResourceDefinition = z.infer<typeof resourceDefinitionSchema>
export type InventoryModel = z.infer<typeof inventoryModelSchema>
export type ResourcesConfig = z.infer<typeof resourcesConfigSchema>
