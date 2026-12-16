import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const hashBuffer = (await scrypt(password, salt, 64)) as Buffer
  return `scrypt$${salt}$${hashBuffer.toString('hex')}`
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const hashParts = storedHash.split('$')
  if (hashParts.length !== 3 || hashParts[0] !== 'scrypt') {
    return false
  }

  const [, salt, expectedHashHex] = hashParts
  const actualHashBuffer = (await scrypt(password, salt, 64)) as Buffer
  const expectedHashBuffer = Buffer.from(expectedHashHex, 'hex')

  if (actualHashBuffer.length !== expectedHashBuffer.length) {
    return false
  }

  return timingSafeEqual(actualHashBuffer, expectedHashBuffer)
}

/**
 * A well-formed hash that no password matches (its expected hash is all zero bytes), so checking a
 * password against it costs one scrypt like a real check.
 */
const UNMATCHABLE_PASSWORD_HASH = ['scrypt', '0'.repeat(32), '0'.repeat(128)].join('$')

/**
 * Checks the password of a sign-in against the stored hash of the account, if there is one. When
 * there is no account or it has no password, the password is still hashed, against
 * `UNMATCHABLE_PASSWORD_HASH`, so the answer takes about as long as a wrong password would: the
 * response time does not tell whether an email has an account with a password.
 *
 * @param password Password sent by the client.
 * @param storedHash Stored hash of the account, or `null` or `undefined` when there is none.
 * @returns `true` only when there is a stored hash and the password matches it.
 */
export async function verifySignInPassword(
  password: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  if (storedHash === null || storedHash === undefined) {
    await verifyPassword(password, UNMATCHABLE_PASSWORD_HASH)
    return false
  }
  return verifyPassword(password, storedHash)
}
