import { z } from 'zod'

/** Every object schema in this package is strict, so a typo in a config file fails validation. */

export const idSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'must be a lowercase snake_case id (a-z, 0-9, _)')

export const textSchema = z
  .string()
  .min(1, 'must not be empty')
  .refine((value) => value.trim() === value, 'must not start or end with whitespace')

/** Documentation only: no code evaluates it. */
export const formulaTextSchema = textSchema

export const positiveNumberSchema = z.number().positive()

export const nonNegativeNumberSchema = z.number().nonnegative()

export const positiveIntSchema = z.number().int().positive()

export const nonNegativeIntSchema = z.number().int().nonnegative()

export const outputBackgroundSchema = z.enum(['transparent', 'opaque'])

/** `icon` is the asset id that the image generator writes. */
export const iconFieldsShape = {
  icon: idSchema,
  icon_visual_description: textSchema,
} as const

/** Read by the image generator only. */
export const iconFamilyShape = {
  icon_master_prompt: textSchema,
  icon_output_background: outputBackgroundSchema,
} as const

/** Units by resource id. The reference rules check the ids. */
export const resourceQuantityMapSchema = z.record(idSchema, positiveIntSchema)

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
