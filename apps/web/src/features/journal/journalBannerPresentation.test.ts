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
      'Trade',
      'Trade',
    ])
  })

  it.each([
    ['station.building.construction.completed.v1', 'Construction'],
    ['station.building.upgrade.finalize.v1', 'Upgrade'],
    ['station.mining.rig.arrived.v1', 'Mining'],
    ['station.mining.rig.returned.v1', 'Return'],
    ['station.trade.trip.arrived.v1', 'Trade'],
    ['station.trade.trip.returned.v1', 'Trade'],
    ['station.unknown.v1', 'Archive'],
  ])('labels %s as %s', (eventType, label) => {
    expect(journalNotificationCategoryLabel(eventType)).toBe(label)
  })
})
