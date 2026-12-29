import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'
import { requestErrorMessage } from '../../api/requestErrorMessage'

/** What a form of the account says when the API refuses it. */
export function accountErrorMessage(error: unknown): string {
  switch (apiErrorCodeOf(error)) {
    case 'invalid_credentials':
      return 'Your current password is not right.'
    case 'email_already_used':
      return 'Another account uses this email.'
    case 'google_identity_in_use':
      return 'This Google account is already linked to another player.'
    case 'apple_identity_in_use':
      return 'This Apple account is already linked to another player.'
    case 'invalid_payload':
      return `Check the email, and use a password of ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`
    case 'unauthorized':
      return 'You are signed out. Log in and try again.'
    default:
      return requestErrorMessage(error, 'Nothing was saved. Check your connection and try again.')
  }
}
