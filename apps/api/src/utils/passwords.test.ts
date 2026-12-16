import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword, verifySignInPassword } from './passwords.js'

/** Runs `work` and gives the time it took, in milliseconds. */
async function timed(work: () => Promise<unknown>): Promise<number> {
  const start = performance.now()
  await work()
  return performance.now() - start
}

describe('password utils', () => {
  it('hashes and verifies valid password', async () => {
    const hash = await hashPassword('my-password')
    expect(await verifyPassword('my-password', hash)).toBe(true)
    expect(await verifyPassword('wrong-password', hash)).toBe(false)
  })

  it('rejects invalid hash format', async () => {
    expect(await verifyPassword('anything', 'not-a-valid-hash')).toBe(false)
  })

  it('checks a sign-in password against the stored hash, and refuses one without a hash', async () => {
    const hash = await hashPassword('my-password')
    expect(await verifySignInPassword('my-password', hash)).toBe(true)
    expect(await verifySignInPassword('wrong-password', hash)).toBe(false)
    expect(await verifySignInPassword('my-password', null)).toBe(false)
    expect(await verifySignInPassword('my-password', undefined)).toBe(false)
  })

  it('takes a hash of the password also when there is no stored hash', async () => {
    const hash = await hashPassword('my-password')
    // Warm up, then compare the median of a few runs of each, so a pause of the process does not
    // decide the result.
    await verifySignInPassword('wrong-password', hash)
    const median = async (storedHash: string | null) => {
      const runs: number[] = []
      for (let run = 0; run < 5; run += 1) {
        runs.push(await timed(() => verifySignInPassword('wrong-password', storedHash)))
      }
      return runs.sort((a, b) => a - b)[2] ?? 0
    }
    const withHash = await median(hash)
    const withoutHash = await median(null)
    // A scrypt takes tens of milliseconds; skipping it would take well under a tenth of that.
    expect(withoutHash).toBeGreaterThan(withHash / 3)
  })
})
