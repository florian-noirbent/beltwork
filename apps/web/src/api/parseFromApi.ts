import type { z } from 'zod'

/**
 * Parses what the API sent, and drops the fields the schema does not know. The schemas are strict
 * and compiled into the page, so without this a page left open over a deployment would refuse every
 * answer that gained a field.
 */
export function parseFromApi<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.ZodSafeParseResult<z.output<Schema>> {
  const result = schema.safeParse(value)
  if (result.success) {
    return result
  }

  const known = structuredClone(value)
  for (const issue of result.error.issues) {
    if (issue.code !== 'unrecognized_keys') {
      return result
    }
    const parent = issue.path.reduce<unknown>(
      (node, key) => (node as Record<PropertyKey, unknown>)[key],
      known,
    ) as Record<string, unknown>
    for (const key of issue.keys) {
      delete parent[key]
    }
  }
  return schema.safeParse(known)
}
