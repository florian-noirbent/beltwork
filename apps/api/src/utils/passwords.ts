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
 * Its expected hash is all zero bytes, so a check against it costs one scrypt like a real check and
 * never succeeds.
 */
const UNMATCHABLE_PASSWORD_HASH = ['scrypt', '0'.repeat(32), '0'.repeat(128)].join('$')

/**
 * Without an account or a password, it still hashes against `UNMATCHABLE_PASSWORD_HASH`, so the
 * response time does not tell whether an email has an account.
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
