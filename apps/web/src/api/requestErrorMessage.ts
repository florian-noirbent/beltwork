import { apiErrorCodeOf } from './errors'

/** What a form says of a failed request. `failed` is for any cause without a sentence of its own. */
export function requestErrorMessage(error: unknown, failed: string): string {
  switch (apiErrorCodeOf(error)) {
    case 'rate_limited':
      return 'Too many attempts. Wait a few minutes and try again.'
    case 'email_unavailable':
      return 'We cannot send emails right now. Try again later.'
    default:
      return failed
  }
}
