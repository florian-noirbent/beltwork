import { describe, expect, it } from 'vitest'
import { formatCredits } from './creditsFormat'

describe('formatCredits', () => {
  it('groups the thousands of whole credits', () => {
    expect(formatCredits(0)).toBe('0 cr')
    expect(formatCredits(12_345)).toBe('12,345 cr')
    expect(formatCredits(-300)).toBe('-300 cr')
  })
})
