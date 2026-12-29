import { createHash, randomBytes } from 'node:crypto'

/** The secret of a link in an email. The database holds only its hash. */
export function createLinkToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashLinkToken(token) }
}

/** The token is random, so a fast hash without a salt is enough. */
export function hashLinkToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
