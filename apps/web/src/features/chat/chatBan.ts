import { chatPostConflictErrorSchema } from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/**
 * The time left of the player's ban from posting, which comes with a refused message and with each
 * message sent during the ban.
 *
 * @param error Anything caught from a post.
 * @returns Seconds until the player may post again, or `null` when the error carries no ban.
 */
export function chatBanSecondsOf(error: unknown): number | null {
  if (!(error instanceof ApiRequestError)) {
    return null
  }
  const parsed = chatPostConflictErrorSchema.safeParse(error.body)
  return parsed.success ? (parsed.data.details[0]?.retry_after_seconds ?? null) : null
}
