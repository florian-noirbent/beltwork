import { describe, expect, it } from 'vitest'
import { journalBannerTagline } from './journalBannerPresentation'

describe('journalBannerTagline', () => {
  it.each([
    ['info', 'Completion registered'],
    ['important', 'Completion registered'],
    ['warning', 'Needs attention'],
  ] as const)('reads, for a %s entry, %s', (importance, tagline) => {
    expect(journalBannerTagline(importance)).toBe(tagline)
  })
})
