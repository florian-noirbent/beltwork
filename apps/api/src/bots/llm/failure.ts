import type { LanguageModelResult, LanguageModelUsage } from '@beltwork/bots'

/** The longest failure message kept, in characters: an endpoint may answer a whole page. */
const MAX_MESSAGE_LENGTH = 300

/** Why a call gave no answer. */
export type FailureReason = Extract<LanguageModelResult, { readonly kind: 'failure' }>['reason']

/**
 * Builds the failure of a call. The message is stored and shown to operators, so the key of the
 * endpoint is taken out, should the endpoint repeat it.
 *
 * @param reason The kind of failure.
 * @param message What the endpoint or the client said.
 * @param apiKey The key to take out, if any.
 * @param usage The tokens that the call used anyway.
 */
export function failure(
  reason: FailureReason,
  message: string,
  apiKey: string | undefined,
  usage: LanguageModelUsage | null = null,
): LanguageModelResult {
  const safe = apiKey === undefined ? message : message.replaceAll(apiKey, '[key]')
  return { kind: 'failure', reason, message: safe.slice(0, MAX_MESSAGE_LENGTH), usage }
}
