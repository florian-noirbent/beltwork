import { z } from 'zod'

/**
 * Building blocks shared by the per-file schemas.
 *
 * Every object schema in this package is strict: a key that the schema does not name is an error,
 * so a typo in a config file (`base_bulid_cost`) fails validation instead of being dropped.
 */

/** Lowercase snake_case identifier, such as `metal_plates` or `fusion_reactor`. */
export const idSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'must be a lowercase snake_case id (a-z, 0-9, _)')

/** Display text: non-empty and without leading or trailing whitespace. */
export const textSchema = z
  .string()
  .min(1, 'must not be empty')
  .refine((value) => value.trim() === value, 'must not start or end with whitespace')

/** Free-form description of a rule or formula. Documentation only: no code evaluates it. */
export const formulaTextSchema = textSchema

/** Strictly positive finite number. */
export const positiveNumberSchema = z.number().positive()

/** Finite number that may be zero but not negative. */
export const nonNegativeNumberSchema = z.number().nonnegative()

/** Strictly positive integer. */
export const positiveIntSchema = z.number().int().positive()

/** Integer that may be zero but not negative. */
export const nonNegativeIntSchema = z.number().int().nonnegative()

/** Background mode of a generated image. */
export const outputBackgroundSchema = z.enum(['transparent', 'opaque'])

/**
 * Fields carried by every config entry that has a generated icon. `icon` is the asset id that the
 * image generator writes (`apps/web/public/assets/icons/<family>/<icon>.png`).
 */
export const iconFieldsShape = {
  icon: idSchema,
  icon_visual_description: textSchema,
} as const

/**
 * Family-level fields of a config file whose entries have icons. They are read by
 * `scripts/generate-assets-openai.mjs` and are not used by the game.
 */
export const iconFamilyShape = {
  icon_master_prompt: textSchema,
  icon_output_background: outputBackgroundSchema,
} as const

/**
 * Map from resource id to a positive amount, such as a build cost. Resource ids are checked
 * against `resources.json` by the cross-file reference rules.
 */
export const resourceAmountMapSchema = z.record(idSchema, positiveNumberSchema)

/** Same as {@link resourceAmountMapSchema}, for whole-unit amounts. */
export const resourceQuantityMapSchema = z.record(idSchema, positiveIntSchema)

/**
 * Adds an issue for every value that appears more than once in `values`.
 *
 * @param ctx Refinement context of the enclosing schema.
 * @param values Values to check, in the order of the array they come from.
 * @param pathOf Builds the issue path of the value at a given index.
 * @param label Name of the value in the message, such as `resource id`.
 */
export function reportDuplicates(
  ctx: z.RefinementCtx,
  values: readonly string[],
  pathOf: (index: number) => PropertyKey[],
  label: string,
): void {
  const firstIndexByValue = new Map<string, number>()
  values.forEach((value, index) => {
    const firstIndex = firstIndexByValue.get(value)
    if (firstIndex === undefined) {
      firstIndexByValue.set(value, index)
      return
    }
    ctx.addIssue({
      code: 'custom',
      path: pathOf(index),
      message: `duplicate ${label} "${value}" (first defined at index ${firstIndex})`,
    })
  })
}
