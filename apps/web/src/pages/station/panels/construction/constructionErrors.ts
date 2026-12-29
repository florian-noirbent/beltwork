import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../../../api/errors'

export type ConstructionCommand = 'build' | 'upgrade' | 'cancel' | 'move'

/**
 * The build, upgrade, cancel and move refusals. A refusal carries only its code; the panels show the
 * details from the station snapshot, which the page reloads after it.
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
  vip_required: 'The queue is no longer open to you: a job can start once the running one ends.',
  needed_by_queue: 'A waiting job needs this one. Cancel that job first.',
  queue_item_not_found: 'This job no longer waits: it has started or was cancelled.',
  building_not_found: 'The building no longer exists.',
}

const fallbackMessages: Record<ConstructionCommand, string> = {
  build: 'Build failed. Please try again.',
  upgrade: 'Upgrade failed. Please try again.',
  cancel: 'Cancel failed. Please try again.',
  move: 'Move failed. Please try again.',
}

/** After a refusal, the station snapshot the panels read is stale and should be reloaded. */
export function isConstructionRefusal(error: unknown): boolean {
  const code = apiErrorCodeOf(error)
  return code !== null && refusalMessages[code] !== undefined
}

export function constructionErrorMessage(command: ConstructionCommand, error: unknown): string {
  const code = apiErrorCodeOf(error)
  const refusal = code === null ? undefined : refusalMessages[code]
  return refusal ?? fallbackMessages[command]
}
