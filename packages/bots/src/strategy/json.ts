/**
 * Reads the JSON object of a model's answer. It accepts what small models add around it: a code
 * fence, or a sentence before or after.
 *
 * @returns The object, or `null` when the text holds none.
 */
export function readJsonObject(text: string): Readonly<Record<string, unknown>> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end < start) {
    return null
  }
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1))
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : null
  } catch {
    return null
  }
}
