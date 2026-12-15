import { describe, expect, it } from 'vitest'
import { journalNotificationCategoryLabel } from './journalBannerPresentation'

describe('journalNotificationCategoryLabel', () => {
  it.each([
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
