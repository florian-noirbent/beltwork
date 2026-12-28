import type { EmailMessage } from '../application/ports/email.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

/** Which email it is, for the logs. */
type EmailKind = 'contact' | 'withdrawal' | 'withdrawal_receipt' | 'password_reset'

/**
 * Throws `email_unavailable` when the email is not sent. The error of the mail server may quote an
 * address or the message, so only its codes are logged.
 */
export async function sendEmail(
  services: Pick<AppServices, 'email' | 'logger'>,
  kind: EmailKind,
  message: EmailMessage,
): Promise<void> {
  if (services.email === null) {
    throw new ApiError('email_unavailable')
  }
  try {
    await services.email.send(message)
  } catch (error) {
    const { code, responseCode } = error as Record<string, unknown>
    services.logger.error({ kind, code, responseCode }, 'email_failed')
    throw new ApiError('email_unavailable')
  }
}
