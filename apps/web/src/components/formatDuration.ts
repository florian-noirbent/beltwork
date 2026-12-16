/**
 * Formats a duration for a panel: `45 s`, `1 min 30 s`, `2 h 5 min`. The factory panels show
 * cycle times with it, and the mining panels the parts of a trip.
 *
 * @param totalSeconds Seconds, rounded to the nearest whole second; a negative value counts as 0.
 * @returns The text.
 */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`
  }
  if (minutes > 0) {
    return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`
  }
  return `${rest} s`
}
