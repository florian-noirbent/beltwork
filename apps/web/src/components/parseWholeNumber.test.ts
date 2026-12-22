import { describe, expect, it } from 'vitest'
import { parseWholeNumberUpTo } from './parseWholeNumber'

describe('parseWholeNumberUpTo', () => {
  it.each([
    ['1', 1],
    [' 12 ', 12],
    ['500', 500],
  ])('reads %j', (text, expected) => {
    expect(parseWholeNumberUpTo(text, 500)).toBe(expected)
  })

  it.each(['', '0', '501', '-1', '1.5', '1e2', 'ten'])('refuses %j', (text) => {
    expect(parseWholeNumberUpTo(text, 500)).toBeNull()
  })
})
