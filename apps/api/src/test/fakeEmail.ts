import type { EmailMessage, EmailSender } from '../application/ports/email.js'

/** Keeps every email in memory. */
export class FakeEmail implements EmailSender {
  readonly publisherAddress = 'publisher@example.com'
  readonly sent: EmailMessage[] = []
  isDown = false
  /** Emails to these addresses fail. */
  readonly refusedRecipients = new Set<string>()

  send(message: EmailMessage): Promise<void> {
    if (this.isDown || this.refusedRecipients.has(message.to)) {
      return Promise.reject(new Error(`the mail server refused ${message.to}`))
    }
    this.sent.push(message)
    return Promise.resolve()
  }
}
