export type EmailMessage = {
  readonly to: string
  /** Of the game, never of a visitor. */
  readonly subject: string
  /** The only place for what a visitor wrote. */
  readonly text: string
  readonly replyTo?: string
}

export interface EmailSender {
  /** Where the messages for the publisher go. */
  readonly publisherAddress: string

  /** Rejects when the mail server did not accept the message. */
  send(message: EmailMessage): Promise<void>
}
