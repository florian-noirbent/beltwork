import { chatPostConflictErrorSchema } from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/** `null` when the error carries no ban. */
export function chatBanSecondsOf(error: unknown): number | null {
  if (!(error instanceof ApiRequestError)) {
    return null
  }
  const parsed = chatPostConflictErrorSchema.safeParse(error.body)
  return parsed.success ? (parsed.data.details[0]?.retry_after_seconds ?? null) : null
}
