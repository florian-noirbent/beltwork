import { describe, expect, it } from 'vitest'
import { formatSince } from './formatSince'

describe('formatSince', () => {
  const since = new Date('2026-12-19T10:00:00.000Z')
  const at = (seconds: number) => since.getTime() + seconds * 1000

  it('says just now under 45 seconds, then minutes, then hours', () => {
    expect(formatSince(since, at(0))).toBe('just now')
    expect(formatSince(since, at(44))).toBe('just now')
    expect(formatSince(since, at(240))).toBe('4 min ago')
    expect(formatSince(since, at(2 * 3600))).toBe('2 h ago')
  })

  it('treats a time in the future as now', () => {
    expect(formatSince(since, at(-30))).toBe('just now')
  })
})
