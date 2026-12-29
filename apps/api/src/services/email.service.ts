import type { EmailMessage } from '../application/ports/email.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

/** Where `npm run dev:web` serves the web app. */
const DEVELOPMENT_WEB_APP_URL = 'http://localhost:5173'

/** Which email it is, for the logs. */
type EmailKind =
  'contact' | 'withdrawal' | 'withdrawal_receipt' | 'password_reset' | 'purchase_confirmation'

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

/** The start of a link to a page of the web app, without a slash at its end. */
export function webAppUrl({ env }: Pick<AppServices, 'env'>): string {
  return env.WEB_APP_URL ?? DEVELOPMENT_WEB_APP_URL
}
