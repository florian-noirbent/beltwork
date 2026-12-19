/**
 * @param since When the station was last updated.
 * @param nowMs The current time.
 * @returns How long ago that was, in words: `just now`, `4 min ago`, `2 h ago`.
 */
export function formatSince(since: Date, nowMs: number): string {
  const seconds = Math.max(0, Math.round((nowMs - since.getTime()) / 1000))
  if (seconds < 45) {
    return 'just now'
  }
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) {
    return `${minutes} min ago`
  }
  return `${Math.round(minutes / 60)} h ago`
}
