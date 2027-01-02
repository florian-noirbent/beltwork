import { t } from '@lingui/core/macro'
/** `45 s`, `1 min 30 s`, `2 h 5 min`. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours > 0) {
    return minutes > 0 ? t`${hours} h ${minutes} min` : t`${hours} h`
  }
  if (minutes > 0) {
    return rest > 0 ? t`${minutes} min ${rest} s` : t`${minutes} min`
  }
  return t`${rest} s`
}
