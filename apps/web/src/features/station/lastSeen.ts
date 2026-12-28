const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** `5 min ago`, `3 h ago`, `1 day ago`, `12 days ago`. */
export function formatTimeAgo(atMs: number, nowMs: number): string {
  const elapsedMs = Math.max(0, nowMs - atMs)
  if (elapsedMs < HOUR_MS) {
    return `${Math.max(1, Math.floor(elapsedMs / MINUTE_MS))} min ago`
  }
  if (elapsedMs < DAY_MS) {
    return `${Math.floor(elapsedMs / HOUR_MS)} h ago`
  }
  const days = Math.floor(elapsedMs / DAY_MS)
  return days === 1 ? '1 day ago' : `${days} days ago`
}
