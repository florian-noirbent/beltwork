import { and, eq, gt } from 'drizzle-orm'
import { createHash, randomBytes } from 'node:crypto'
import type { Tx } from '../db/client.js'
import { lockPlayerRow, lockPlayerRowByEmail } from '../db/row-locks.js'
import { passwordResetTokens, players } from '../db/schema.js'
import { ApiError, isApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { hashPassword } from '../utils/passwords.js'
import { sendEmail } from './email.service.js'
import { revokeSessionsOfPlayer } from './session.service.js'

export const PASSWORD_RESET_DURATION_MS = 60 * 60 * 1000

/** At most one email per account within it, so that nobody can flood a player's mailbox. */
export const PASSWORD_RESET_PAUSE_MS = 2 * 60 * 1000

/** Where `npm run dev:web` serves the web app. */
const DEVELOPMENT_WEB_APP_URL = 'http://localhost:5173'

/**
 * Does not wait for the email, nor for the lookup of the account: the time of the answer would tell
 * whether the account exists.
 */
export function startPasswordReset(services: AppServices, email: string): void {
  if (services.email === null) {
    throw new ApiError('email_unavailable')
  }
  sendPasswordResetEmail(services, email).catch((error: unknown) => {
    // `sendEmail` has logged its own failure.
    if (!isApiError(error)) {
      services.logger.error({ err: error }, 'password_reset_request_failed')
    }
  })
}

/**
 * `email` is normalized. A player who only used Google may set a password this way: the email
 * proves that the address is theirs.
 */
export async function sendPasswordResetEmail(services: AppServices, email: string): Promise<void> {
  const created = await createToken(services, email)
  if (created === null) {
    return
  }
  const { token, tokenHash } = created
  // In the fragment, which browsers send to no server, so no log holds it.
  const link = `${services.env.WEB_APP_URL ?? DEVELOPMENT_WEB_APP_URL}/reset-password#token=${token}`
  try {
    await sendEmail(services, 'password_reset', {
      to: email,
      subject: 'Beltwork: set a new password',
      text: [
        'Someone asked to set a new password for the Beltwork account of this address.',
        '',
        'Open this link within one hour to choose it:',
        link,
        '',
        'If it was not you, ignore this email: your password stays the same.',
      ].join('\n'),
    })
  } catch (error) {
    // So that the player can ask again at once.
    await services.db
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.tokenHash, tokenHash))
    throw error
  }
}

/**
 * Sets the password and signs the player out everywhere. The token works once: of two requests with
 * the same one, the second finds no row. Returns the player's id.
 */
export async function resetPassword(
  services: AppServices,
  token: string,
  password: string,
): Promise<string> {
  const now = services.clock.now()
  const isUsable = and(
    eq(passwordResetTokens.tokenHash, hashToken(token)),
    gt(passwordResetTokens.expiresAt, now),
  )
  const [found] = await services.db
    .select({ playerId: passwordResetTokens.playerId })
    .from(passwordResetTokens)
    .where(isUsable)
  if (found === undefined) {
    throw new ApiError('invalid_reset_token')
  }
  const { playerId } = found
  const passwordHash = await hashPassword(password)

  await services.db.transaction(async (tx) => {
    // First, like every transaction that changes the tokens of a player, so that none deadlock.
    await lockPlayerRow(tx, playerId)
    const used = await tx
      .delete(passwordResetTokens)
      .where(isUsable)
      .returning({ id: passwordResetTokens.id })
    if (used.length === 0) {
      throw new ApiError('invalid_reset_token')
    }
    await tx.update(players).set({ passwordHash, updatedAt: now }).where(eq(players.id, playerId))
    await deletePasswordResetTokens(tx, playerId)
    await revokeSessionsOfPlayer(tx, playerId, now)
  })
  return playerId
}

/** Call it when the email or the password changes, after the player's row is written. */
export async function deletePasswordResetTokens(tx: Tx, playerId: string): Promise<void> {
  await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.playerId, playerId))
}

/** `null` when no account has the email, or its last link is too recent. */
async function createToken(
  services: Pick<AppServices, 'db' | 'clock'>,
  email: string,
): Promise<{ token: string; tokenHash: string } | null> {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashToken(token)
  const now = services.clock.now()

  return services.db.transaction(async (tx) => {
    const playerId = await lockPlayerRowByEmail(tx, email)
    if (playerId === null) {
      return null
    }
    const [recent] = await tx
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.playerId, playerId),
          gt(passwordResetTokens.createdAt, new Date(now.getTime() - PASSWORD_RESET_PAUSE_MS)),
        ),
      )
      .limit(1)
    if (recent !== undefined) {
      return null
    }
    await tx.insert(passwordResetTokens).values({
      playerId,
      tokenHash,
      createdAt: now,
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_DURATION_MS),
    })
    return { token, tokenHash }
  })
}

/** The token is random, so a fast hash without a salt is enough. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
