import { type ChatSuspensionDetail, chatPostConflictErrorSchema } from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

function conflictOf(error: unknown) {
  const body = error instanceof ApiRequestError ? error.body : null
  return chatPostConflictErrorSchema.safeParse(body).data
}

/** `null` when the error carries no ban of the automated check. */
export function chatBanSecondsOf(error: unknown): number | null {
  const conflict = conflictOf(error)
  return conflict === undefined || conflict.error === 'chat_suspended'
    ? null
    : (conflict.details[0]?.retry_after_seconds ?? null)
}

/** `null` when the publisher did not stop the player from posting. */
export function chatSuspensionOf(error: unknown): Pick<ChatSuspensionDetail, 'until'> | null {
  const conflict = conflictOf(error)
  return conflict?.error === 'chat_suspended' ? (conflict.details[0] ?? null) : null
}
