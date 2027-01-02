import { t } from '@lingui/core/macro'
import type { MapStation } from '../../types/app'
import { formatDurationMs } from '../market/marketFormat'

/**
 * What a station is doing about its course, or `null` while it is parked.
 *
 * @param supply What it waits for when it does. Only the player's own station tells its name.
 */
export function courseText(
  { course, arrivesAtMs }: Pick<MapStation, 'course' | 'arrivesAtMs'>,
  nowMs: number,
  supply = 'supplies',
): string | null {
  if (course === null) {
    return null
  }
  return arrivesAtMs === null
    ? t`Waits for ${supply} to drift on`
    : t`Parks in ${formatDurationMs(arrivesAtMs - nowMs)}`
}
