import { createTransport, type Transporter } from 'nodemailer'
import type { EmailMessage, EmailSender } from '../application/ports/email.js'
import type { Env } from '../env-schema.js'

/** For each step of the exchange. A visitor waits for it. */
const TIMEOUT_MS = 10_000

const IMPLICIT_TLS_PORT = 465

const SENDER_NAME = 'Beltwork'

type SmtpOptions = {
  host: string
  port: number
  auth?: { user: string; pass: string }
  /** Refuses to send over a connection without TLS. */
  requireTls: boolean
  from: string
  publisherAddress: string
}

/**
 * Plain text emails through an SMTP server. Addresses are given to nodemailer as objects, never as
 * header text, so that none can add a recipient or a header.
 */
export class SmtpEmailSender implements EmailSender {
  readonly publisherAddress: string

  private readonly from: { name: string; address: string }

  private readonly transport: Transporter

  constructor(options: SmtpOptions) {
    this.publisherAddress = options.publisherAddress
    this.from = { name: SENDER_NAME, address: options.from }
    const isImplicitTls = options.port === IMPLICIT_TLS_PORT
    this.transport = createTransport({
      host: options.host,
      port: options.port,
      secure: isImplicitTls,
      requireTLS: options.requireTls && !isImplicitTls,
      auth: options.auth,
      dnsTimeout: TIMEOUT_MS,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: { name: '', address: message.to },
      replyTo: message.replyTo === undefined ? undefined : { name: '', address: message.replyTo },
      subject: message.subject,
      text: message.text,
    })
  }
}

/** `null` without the settings: nothing can be sent. */
export function createEmailSender(
  env: Pick<
    Env,
    | 'NODE_ENV'
    | 'SMTP_HOST'
    | 'SMTP_PORT'
    | 'SMTP_USER'
    | 'SMTP_PASSWORD'
    | 'MAIL_FROM'
    | 'CONTACT_EMAIL'
  >,
): EmailSender | null {
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM, CONTACT_EMAIL } = env
  if (SMTP_HOST === undefined || MAIL_FROM === undefined || CONTACT_EMAIL === undefined) {
    return null
  }
  return new SmtpEmailSender({
    host: SMTP_HOST,
    port: env.SMTP_PORT,
    auth:
      SMTP_USER === undefined || SMTP_PASSWORD === undefined
        ? undefined
        : { user: SMTP_USER, pass: SMTP_PASSWORD },
    requireTls: env.NODE_ENV === 'production',
    from: MAIL_FROM,
    publisherAddress: CONTACT_EMAIL,
  })
}
