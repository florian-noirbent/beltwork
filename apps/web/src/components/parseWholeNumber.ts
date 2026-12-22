/**
 * Reads a whole number that the player typed in a field with a maximum.
 *
 * @param text The input's value.
 * @param max The largest number accepted.
 * @returns The whole number from 1 to `max`, or `null` for anything else.
 */
export function parseWholeNumberUpTo(text: string, max: number): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const value = Number(trimmed)
  return value >= 1 && value <= max ? value : null
}
