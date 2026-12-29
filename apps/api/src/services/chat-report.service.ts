import type {
  ChatDecision,
  ChatReportReason,
  ChatReportView,
  ChatSuspensionDays,
} from '@beltwork/contracts'
import { and, asc, eq, isNotNull, or } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import type { Tx } from '../db/client.js'
import { keyShareChatMessage, keySharePlayer } from '../db/row-locks.js'
import { chatMessages, chatReports, chatStandings, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate } from '../infra/live-update-channel.js'
import type { AppServices } from '../types/api.js'
import { createLinkToken, hashLinkToken } from '../utils/link-token.js'
import { oneLine } from '../utils/one-line.js'
import { liftChatSuspension, runningSuspension, suspendFromChat } from './chat-standing.service.js'
import { sendEmail, webAppUrl } from './email.service.js'

type ChatMessageRow = typeof chatMessages.$inferSelect

type ChatReportRow = typeof chatReports.$inferSelect

const REASON_NAMES: Record<ChatReportReason, string> = {
  abuse: 'Insult, hate or threat',
  sexual: 'Sexual content',
  spam: 'Spam or scam',
  other: 'Something else',
}

/**
 * The emails on their way, by message. A report that comes meanwhile shares the outcome, so that two
 * at once send one email, and neither is told that it went out when it did not.
 */
const emailsOnTheirWay = new Map<number, Promise<void>>()

/**
 * Stores the report and emails the publisher a link to `decideOnReport`. Only the first report of a
 * message sends an email: the page behind its link counts the others.
 *
 * @throws ApiError `chat_message_not_found` for the player's own message too, and
 * `email_unavailable` when the publisher got no email about the message: the player can report it
 * again.
 */
export async function reportChatMessage(
  services: Pick<AppServices, 'db' | 'clock' | 'env' | 'email' | 'logger'>,
  reporterId: string,
  messageId: number,
  reason: ChatReportReason,
): Promise<void> {
  if (services.email === null) {
    throw new ApiError('email_unavailable')
  }
  const { reportId, message, reporterName } = await storeReport(
    services,
    reporterId,
    messageId,
    reason,
  )
  let onItsWay = emailsOnTheirWay.get(messageId)
  if (onItsWay === undefined) {
    onItsWay = emailReport(services, services.email.publisherAddress, {
      reportId,
      message,
      reporterName,
      reason,
    }).finally(() => emailsOnTheirWay.delete(messageId))
    emailsOnTheirWay.set(messageId, onItsWay)
  }
  await onItsWay
}

async function storeReport(
  { db, clock }: Pick<AppServices, 'db' | 'clock'>,
  reporterId: string,
  messageId: number,
  reason: ChatReportReason,
): Promise<{ reportId: string; message: ChatMessageRow; reporterName: string }> {
  return db.transaction(async (tx) => {
    if (!(await keySharePlayer(tx, reporterId))) {
      throw new ApiError('unauthorized')
    }
    const message = await keyShareChatMessage(tx, eq(chatMessages.id, messageId))
    if (message === undefined || message.playerId === reporterId) {
      throw new ApiError('chat_message_not_found')
    }
    await tx
      .insert(chatReports)
      .values({
        messageId,
        reporterId,
        reportedPlayerId: message.playerId,
        authorName: message.authorName,
        body: message.body,
        sentAt: message.sentAt,
        reason,
        createdAt: clock.now(),
      })
      .onConflictDoNothing()

    const [stored] = await tx
      .select({ reportId: chatReports.id, reporterName: players.displayName })
      .from(chatReports)
      .innerJoin(players, eq(players.id, chatReports.reporterId))
      .where(and(eq(chatReports.messageId, messageId), eq(chatReports.reporterId, reporterId)))
    if (stored === undefined) {
      throw new Error('the chat report was not inserted')
    }
    return { ...stored, message }
  })
}

/**
 * Sends nothing when the publisher already has an email about the message. The token of the link is
 * stored only once the email is sent, so that after a
 * failure or a crash the next report of the message sends an email.
 */
async function emailReport(
  services: Pick<AppServices, 'db' | 'env' | 'email' | 'logger'>,
  publisherAddress: string,
  report: {
    reportId: string
    message: ChatMessageRow
    reporterName: string
    reason: ChatReportReason
  },
): Promise<void> {
  const { reportId, message, reporterName, reason } = report
  const [emailed] = await services.db
    .select({ id: chatReports.id })
    .from(chatReports)
    .where(and(eq(chatReports.messageId, message.id), isNotNull(chatReports.tokenHash)))
    .limit(1)
  if (emailed !== undefined) {
    return
  }
  const { token, tokenHash } = createLinkToken()
  await sendEmail(services, 'chat_report', {
    to: publisherAddress,
    subject: `[Beltwork] Chat report: ${REASON_NAMES[reason]}`,
    text: [
      `${oneLine(message.authorName)} wrote on ${message.sentAt.toISOString()}:`,
      `> ${oneLine(message.body)}`,
      '',
      `Reported by: ${oneLine(reporterName)}`,
      '',
      'Open this link to remove the message or to stop its author from chatting:',
      // In the fragment, which browsers send to no server, so no log holds it.
      `${webAppUrl(services)}/chat-report#token=${token}`,
      '',
      'Do not forward this email: whoever has the link can decide.',
    ].join('\n'),
  })
  await services.db.update(chatReports).set({ tokenHash }).where(eq(chatReports.id, reportId))
}

/** @throws ApiError `chat_report_not_found` for an unknown token. */
export async function viewReport(
  { db, clock }: Pick<AppServices, 'db' | 'clock'>,
  token: string,
): Promise<ChatReportView> {
  return db.transaction(async (tx) => toView(tx, await requireReport(tx, token), clock.now()))
}

/**
 * Runs under the lock of the posts, so that a message on its way is either removed here or refused
 * when it is stored.
 *
 * @throws ApiError `chat_report_not_found` for an unknown token.
 */
export async function decideOnReport(
  { db, clock, logger }: Pick<AppServices, 'db' | 'clock' | 'logger'>,
  token: string,
  decision: ChatDecision,
): Promise<ChatReportView> {
  // Without the lock, which a caller with a made-up token must not take.
  const report = await requireReport(db, token)
  return db.transaction(async (tx) => {
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.chatPost))
    const now = clock.now()

    switch (decision.action) {
      case 'remove_message':
        await removeMessages(tx, report, 'reported')
        break
      case 'remove_all_messages':
        await removeMessages(tx, report, 'all')
        break
      case 'suspend':
        await suspendAuthor(tx, report, decision.days, now)
        await removeMessages(tx, report, 'reported')
        break
      case 'lift_suspension':
        if (report.reportedPlayerId !== null) {
          await liftChatSuspension(tx, report.reportedPlayerId)
        }
        break
    }
    logger.info(
      { reportId: report.id, playerId: report.reportedPlayerId, action: decision.action },
      'chat_report_decided',
    )
    return toView(tx, report, now)
  })
}

async function requireReport(db: Pick<Tx, 'select'>, token: string): Promise<ChatReportRow> {
  const [report] = await db
    .select()
    .from(chatReports)
    .where(eq(chatReports.tokenHash, hashLinkToken(token)))
  if (report === undefined) {
    throw new ApiError('chat_report_not_found')
  }
  return report
}

async function suspendAuthor(
  tx: Tx,
  { reportedPlayerId }: ChatReportRow,
  days: ChatSuspensionDays,
  now: Date,
): Promise<void> {
  if (reportedPlayerId !== null && (await keySharePlayer(tx, reportedPlayerId))) {
    await suspendFromChat(tx, reportedPlayerId, days, now)
  }
}

async function removeMessages(
  tx: Tx,
  { messageId, reportedPlayerId }: ChatReportRow,
  which: 'reported' | 'all',
): Promise<void> {
  const isReported = eq(chatMessages.id, messageId)
  const removed = await tx
    .delete(chatMessages)
    .where(
      which === 'all' && reportedPlayerId !== null
        ? or(isReported, eq(chatMessages.playerId, reportedPlayerId))
        : isReported,
    )
  if ((removed.rowCount ?? 0) > 0) {
    await notifyLiveUpdate(tx, { kind: 'chat_removed' })
  }
}

async function toView(tx: Tx, report: ChatReportRow, now: Date): Promise<ChatReportView> {
  const { messageId, reportedPlayerId } = report
  const [message] = await tx
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(eq(chatMessages.id, messageId))
  const reports = await tx
    .select({ reason: chatReports.reason })
    .from(chatReports)
    .where(eq(chatReports.messageId, messageId))
    .orderBy(asc(chatReports.createdAt), asc(chatReports.id))
  const [author] =
    reportedPlayerId === null
      ? []
      : await tx
          .select({
            suspendedAt: chatStandings.suspendedAt,
            suspendedUntil: chatStandings.suspendedUntil,
          })
          .from(players)
          .leftJoin(chatStandings, eq(chatStandings.playerId, players.id))
          .where(eq(players.id, reportedPlayerId))
  return {
    message: {
      id: messageId,
      author_name: report.authorName,
      body: report.body,
      sent_at: report.sentAt.toISOString(),
      is_removed: message === undefined,
    },
    reasons: reports.map(({ reason }) => reason),
    is_author_deleted: author === undefined,
    suspension: author === undefined ? null : runningSuspension(author, now),
  }
}
