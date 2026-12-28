import { createServer, type AddressInfo, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { parseEnv } from '../env-schema.js'
import { createEmailSender, SmtpEmailSender } from './smtp-email.js'

let server: Server | undefined

/** A mail server without TLS. It keeps the commands it gets, and each message. */
async function startMailServer() {
  const commands: string[] = []
  const messages: string[] = []
  server = createServer((socket) => {
    let message: string[] | null = null
    let rest = ''
    socket.on('error', () => {})
    socket.write('220 mail.example.com ESMTP\r\n')
    socket.on('data', (data) => {
      const lines = (rest + data.toString('utf8')).split('\r\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (message !== null) {
          if (line === '.') {
            messages.push(message.join('\n'))
            message = null
            socket.write('250 accepted\r\n')
          } else {
            message.push(line)
          }
          continue
        }
        commands.push(line)
        if (line === 'DATA') {
          message = []
          socket.write('354 go on\r\n')
        } else {
          socket.write(line === 'STARTTLS' ? '502 no TLS here\r\n' : '250 fine\r\n')
        }
      }
    })
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, commands, messages }
}

function senderTo(port: number, requireTls = false) {
  return new SmtpEmailSender({
    host: '127.0.0.1',
    port,
    requireTls,
    from: 'game@example.com',
    publisherAddress: 'owner@example.com',
  })
}

afterEach(() => {
  server?.close()
  server = undefined
})

describe('SmtpEmailSender', () => {
  it('sends a plain text email from the game, with the visitor as the one to answer', async () => {
    const mail = await startMailServer()

    await senderTo(mail.port).send({
      to: 'owner@example.com',
      replyTo: 'visitor@example.com',
      subject: 'Contact',
      text: 'Hello',
    })

    expect(mail.commands).toContain('MAIL FROM:<game@example.com>')
    expect(mail.commands.filter((line) => line.startsWith('RCPT'))).toEqual([
      'RCPT TO:<owner@example.com>',
    ])
    expect(mail.messages).toHaveLength(1)
    expect(mail.messages[0]).toMatch(/^From: Beltwork <game@example.com>$/m)
    expect(mail.messages[0]).toMatch(/^Reply-To: visitor@example.com$/m)
    expect(mail.messages[0]).toMatch(/^Content-Type: text\/plain/m)
    expect(mail.messages[0]).toMatch(/\n\nHello$/)
  })

  it('lets no text of a visitor add a header or a recipient', async () => {
    const mail = await startMailServer()

    await senderTo(mail.port).send({
      to: 'owner@example.com',
      replyTo: 'a@example.com\r\nBcc: victim@example.com',
      subject: 'Contact\r\nBcc: victim@example.com',
      text: 'Hello\r\n.\r\nRCPT TO:<victim@example.com>',
    })

    expect(mail.commands.filter((line) => line.startsWith('RCPT'))).toHaveLength(1)
    const [headers] = mail.messages[0].split('\n\n')
    expect(headers).not.toMatch(/^Bcc:/im)
  })

  it('sends nothing without TLS when TLS is required, nor to a server that is away', async () => {
    const mail = await startMailServer()
    const message = { to: 'owner@example.com', subject: 'Contact', text: 'Hello' }

    await expect(senderTo(mail.port, true).send(message)).rejects.toThrow()
    expect(mail.messages).toEqual([])

    server?.close()
    await expect(senderTo(mail.port).send(message)).rejects.toThrow()
  })
})

describe('createEmailSender', () => {
  it('gives no sender without the settings', () => {
    expect(createEmailSender(parseEnv({}))).toBeNull()
    const sender = createEmailSender(
      parseEnv({
        SMTP_HOST: 'smtp.example.com',
        MAIL_FROM: 'game@example.com',
        CONTACT_EMAIL: 'owner@example.com',
      }),
    )
    expect(sender?.publisherAddress).toBe('owner@example.com')
  })
})
