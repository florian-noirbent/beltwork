import { JOURNAL_EVENT_TYPES } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { journalNotificationCategoryLabel } from './journalBannerPresentation'

describe('journalNotificationCategoryLabel', () => {
  it('names the category of every journal event type', () => {
    expect(JOURNAL_EVENT_TYPES.map(journalNotificationCategoryLabel)).toEqual([
      'Construction',
      'Upgrade',
      'Mining',
      'Return',
    ])
  })

  it('files an unknown event type in the archive', () => {
    expect(journalNotificationCategoryLabel('station.unknown.v1')).toBe('Archive')
  })
})
