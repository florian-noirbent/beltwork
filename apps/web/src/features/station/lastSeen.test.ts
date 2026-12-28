import { describe, expect, it } from 'vitest'
import { formatTimeAgo } from './lastSeen'

describe('formatTimeAgo', () => {
  const now = Date.parse('2026-03-11T18:00:00.000Z')

  it.each([
    ['2026-03-11T18:00:30.000Z', '1 min ago'],
    ['2026-03-11T17:01:00.000Z', '59 min ago'],
    ['2026-03-11T17:00:00.000Z', '1 h ago'],
    ['2026-03-10T18:00:01.000Z', '23 h ago'],
    ['2026-03-10T18:00:00.000Z', '1 day ago'],
    ['2026-02-27T18:00:00.000Z', '12 days ago'],
  ])('writes %s as %s', (at, text) => {
    expect(formatTimeAgo(Date.parse(at), now)).toBe(text)
  })
})
