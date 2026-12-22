import { describe, expect, it } from 'vitest'
import { formatChatTime } from './chatTime'

describe('formatChatTime', () => {
  const now = new Date(2026, 2, 11, 18, 0)

  it('shows the time alone for today, and the day with it before', () => {
    const today = formatChatTime(new Date(2026, 2, 11, 14, 5), now)
    const yesterday = formatChatTime(new Date(2026, 2, 10, 14, 5), now)

    expect(today).toMatch(/05/)
    expect(today).not.toMatch(/11/)
    expect(yesterday).toMatch(/10/)
    expect(yesterday).toMatch(/05/)
  })
})
