import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../../../api/errors'

/** A construction command of the station panels. */
export type ConstructionCommand = 'build' | 'upgrade' | 'cancel'

/**
 * The sentence shown for each refusal of the build, upgrade and cancel routes: their `409` codes,
 * and the `404 building_not_found` of a building that no longer exists, such as a construction
 * cancelled in another tab. A refusal carries only its code; the panels show the details (missing
 * units, unmet prerequisites, the life support gate, the running job, the empty slot) from the
 * station snapshot, which the page reloads after a refusal.
 */
const refusalMessages: Partial<Record<ApiErrorCode, string>> = {
  insufficient_resources: 'The station does not hold the cost any more.',
  prerequisite_not_met: 'A prerequisite is not met.',
  life_support_level_too_low: 'Life support does not allow this factory level yet.',
  construction_queue_full: 'Another construction or upgrade is already running.',
  max_level_reached: 'The building is already at its maximum level.',
  building_under_construction: 'The building is still under construction.',
  building_already_upgrading: 'The building is already upgrading.',
  slot_occupied: 'This slot is no longer empty.',
  building_type_already_exists: 'The station already has this building.',
  construction_not_running: 'The building has no construction or upgrade to cancel any more.',
  building_not_found: 'The building no longer exists.',
}

const fallbackMessages: Record<ConstructionCommand, string> = {
  build: 'Build failed. Please try again.',
  upgrade: 'Upgrade failed. Please try again.',
  cancel: 'Cancel failed. Please try again.',
}

/**
 * Says whether an error of a construction command is a refusal of the API (one of the codes of
 * {@link refusalMessages}), after which the station snapshot the panels read is stale and should
 * be reloaded.
 *
 * @param error Anything caught from a build, upgrade or cancel call.
 * @returns `true` for a refusal with one of the codes of {@link refusalMessages}.
 */
export function isConstructionRefusal(error: unknown): boolean {
  const code = apiErrorCodeOf(error)
  return code !== null && refusalMessages[code] !== undefined
}

/**
 * The message shown when a build, an upgrade or a cancel fails.
 *
 * @param command The command that failed.
 * @param error Anything caught from its call.
 * @returns The sentence of the refusal code, or a generic sentence for any other failure.
 */
export function constructionErrorMessage(command: ConstructionCommand, error: unknown): string {
  const code = apiErrorCodeOf(error)
  const refusal = code === null ? undefined : refusalMessages[code]
  return refusal ?? fallbackMessages[command]
}
