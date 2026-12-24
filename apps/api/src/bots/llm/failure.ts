import type { LanguageModelResult, LanguageModelUsage } from '@beltwork/bots'

/** An endpoint may answer a whole page. */
const MAX_MESSAGE_LENGTH = 300

export type FailureReason = Extract<LanguageModelResult, { readonly kind: 'failure' }>['reason']

/**
 * The message is shown to operators, so the key of the endpoint is taken out, should the endpoint
 * repeat it.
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
