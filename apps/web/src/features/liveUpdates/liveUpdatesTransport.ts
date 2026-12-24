import { apiRoutes } from '@beltwork/contracts'
import { apiBaseUrl } from '../../api/contractClient'

/**
 * By the number of failures in a row; the last entry repeats. An open stream resets the count. The
 * feeds poll in the meantime.
 */
export const LIVE_UPDATES_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000]

export function liveUpdatesRetryDelayMs(failures: number): number {
  const delays = LIVE_UPDATES_RETRY_DELAYS_MS
  return delays[Math.min(failures, delays.length - 1)] ?? 0
}

export function liveUpdatesUrl(): string {
  return `${apiBaseUrl()}${apiRoutes.stream.open.path}`
}
