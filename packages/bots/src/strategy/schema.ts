import type { GameCatalog } from '@beltwork/game-config'
import { z } from 'zod'

/** The ids that a strategy may name, from the catalog. */
export interface StrategyIds {
  readonly buildings: readonly string[]
  readonly resources: readonly string[]
  readonly products: readonly string[]
  readonly rawResources: readonly string[]
  readonly contractResources: readonly string[]
}

/** Reads the ids a strategy may name. A list only holds ids that its rule can act on. */
export function strategyIds(catalog: GameCatalog): StrategyIds {
  const { buildings, blueprints, resources, contracts, asteroids } = catalog.config
  const mined = new Set(
    asteroids.asteroid_templates.flatMap((template) => Object.keys(template.composition)),
  )
  const products = new Set(
    blueprints.blueprints.flatMap((blueprint) =>
      blueprint.outputs.map((output) => output.resource_id),
    ),
  )
  const all = resources.resources.map((resource) => resource.id)
  return {
    buildings: buildings.buildings
      .filter((building) => building.enabled)
      .map((building) => building.id),
    resources: all,
    products: all.filter((id) => products.has(id)),
    rawResources: all.filter((id) => mined.has(id)),
    contractResources: all.filter((id) =>
      contracts.issuers.some((issuer) =>
        issuer.templates.some((template) => template.resource_id === id),
      ),
    ),
  }
}

/**
 * The schema of the strategy model's answer, a change of the current strategy: `null` keeps a field
 * as it is, because providers that enforce a schema want every field present. Its enums keep a provider that enforces schemas to the
 * ids of the catalog; `parseStrategyAnswer` checks them again for one that does not.
 */
export function strategyAnswerSchema(catalog: GameCatalog) {
  const ids = strategyIds(catalog)
  const units = z.int()
  return z.strictObject({
    plan: z.string().describe('The idea of this session in one or two sentences.'),
    build: z
      .array(z.strictObject({ building: z.enum(ids.buildings), level: units }))
      .nullable()
      .describe('Levels to reach, in order. Null keeps the current value.'),
    produce: z
      .array(z.strictObject({ resource: z.enum(ids.products), units }))
      .nullable()
      .describe('Components to make, with the stock to hold. Null keeps the current value.'),
    sell: z
      .array(z.strictObject({ resource: z.enum(ids.resources), keep: units }))
      .nullable()
      .describe('Goods to sell, with the units to keep. Null keeps the current value.'),
    buy: z
      .array(z.strictObject({ resource: z.enum(ids.resources), units, max_price: units }))
      .nullable()
      .describe(
        'Goods to buy: the stock to hold and the highest unit price, 0 for any price. Null keeps the current value.',
      ),
    mine: z
      .array(z.enum(ids.rawResources))
      .nullable()
      .describe(
        'Raw resources to mine when nothing is lacking, or empty. Null keeps the current value.',
      ),
    deliver: z
      .array(z.enum(ids.contractResources))
      .nullable()
      .describe('Resources whose cycler contract to fill, or empty. Null keeps the current value.'),
    haul: z
      .boolean()
      .nullable()
      .describe('Whether to buy at one hub to sell at another. Null keeps the current value.'),
    memory: z
      .string()
      .nullable()
      .describe('The whole new memory text, which replaces the old one. Null keeps the old one.'),
  })
}

/** JSON Schema keywords that a provider which enforces schemas may refuse. */
const UNSUPPORTED_KEYWORDS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'default',
])

/**
 * Turns a Zod schema into the JSON Schema that structured outputs of the providers accept: every
 * object closed with all its fields required, and no keyword that some of them refuse. The size
 * limits it leaves out are checked by the parser of the answer.
 */
export function providerJsonSchema(schema: z.ZodType): Readonly<Record<string, unknown>> {
  return withoutUnsupported(z.toJSONSchema(schema)) as Readonly<Record<string, unknown>>
}

function withoutUnsupported(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutUnsupported)
  }
  if (typeof value !== 'object' || value === null) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !UNSUPPORTED_KEYWORDS.has(key))
      .map(([key, child]) => [key, withoutUnsupported(child)]),
  )
}
