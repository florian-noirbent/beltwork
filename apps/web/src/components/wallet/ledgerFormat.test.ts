import { describe, expect, it } from 'vitest'
import { formatSignedCredits } from './ledgerFormat'

describe('formatSignedCredits', () => {
  it('signs credits in and out', () => {
    expect(formatSignedCredits(1_200)).toBe('+1,200 cr')
    expect(formatSignedCredits(-300)).toBe('-300 cr')
  })
})
