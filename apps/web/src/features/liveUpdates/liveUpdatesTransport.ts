import { apiRoutes } from '@beltwork/contracts'
import { apiBaseUrl } from '../../api/contractClient'

/**
 * How long `LiveUpdatesProvider` waits before it opens the stream again after the API refused it
 * (`401`, `429`, a `5xx`) or the browser gave it up, by the number of failures in a row: 5 seconds,
 * then 15, then one minute, then 5 minutes for every later one. An open stream resets the count.
 * A transport setting, not a game rule: the feeds poll in the meantime.
 */
export const LIVE_UPDATES_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000]

/**
 * The wait before the next attempt to open the stream.
 *
 * @param failures Failures in a row so far, at least 0.
 * @returns Milliseconds from `LIVE_UPDATES_RETRY_DELAYS_MS`, the last one past its end.
 */
export function liveUpdatesRetryDelayMs(failures: number): number {
  const delays = LIVE_UPDATES_RETRY_DELAYS_MS
  return delays[Math.min(failures, delays.length - 1)] ?? 0
}

/**
 * The URL of the live update stream.
 *
 * @returns `GET /v1/stream` on the API.
 */
export function liveUpdatesUrl(): string {
  return `${apiBaseUrl()}${apiRoutes.stream.open.path}`
}
