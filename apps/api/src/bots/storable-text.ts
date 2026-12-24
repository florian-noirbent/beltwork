/**
 * PostgreSQL stores no null character in a `text` or `jsonb` column, and a language model or a chat
 * message can contain one.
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
