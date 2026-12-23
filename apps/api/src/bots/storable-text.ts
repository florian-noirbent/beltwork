/**
 * Removes the null characters of a value, in every text it holds. PostgreSQL stores none in a
 * `text` or `jsonb` column, and a language model or a chat message can contain one.
 *
 * @param value A JSON value.
 * @returns A copy without them.
 */
export function withoutNullCharacters<T>(value: T): T {
  if (value === null || value === undefined) {
    return value
  }
  return JSON.parse(
    JSON.stringify(value, (_key, nested: unknown) =>
      typeof nested === 'string' ? nested.replaceAll('\0', '') : nested,
    ),
  ) as T
}
