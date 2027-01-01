import { JOURNAL_EVENT_TYPES } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import {
  isJournalEventType,
  JOURNAL_EVENT_TYPE_OPTIONS,
  journalEventTypeLabel,
} from './journalEventTypes'

describe('journal event types', () => {
  it('offers one filter option per registered type, in the order of the registry', () => {
    expect(JOURNAL_EVENT_TYPE_OPTIONS.map((option) => option.value)).toEqual(JOURNAL_EVENT_TYPES)
  })

  it.each([
    ['station.building.construction.completed.v1', 'Construction'],
    ['station.building.upgrade.finalize.v1', 'Upgrade'],
    ['station.mining.rig.arrived.v1', 'Mining'],
    ['station.mining.rig.returned.v1', 'Return'],
    ['station.trade.trip.committed.v1', 'Trade launch'],
    ['station.trade.trip.arrived.v1', 'Trade arrival'],
    ['station.trade.trip.returned.v1', 'Trade return'],
    ['station.contract.delivery.committed.v1', 'Delivery launch'],
    ['station.contract.reward.received.v1', 'Contract reward'],
    ['station.contract.delivery.returned.v1', 'Delivery return'],
    ['station.factory.first_cycle.finished.v1', 'Production'],
    ['station.factory.batch.finished.v1', 'Batch finished'],
    ['station.factory.blocked.v1', 'Factory blocked'],
    ['station.constraint.slowdown.v1', 'Slowdown'],
    ['station.constraint.over_capacity.v1', 'Over capacity'],
    ['station.constraint.supply.v1', 'Supply'],
    ['station.help.sent.v1', 'Help sent'],
    ['station.help.answered.v1', 'Help on its way'],
    ['station.help.received.v1', 'Help received'],
    ['station.relocated.v1', 'Relocation'],
    ['station.unknown.v1', 'Archive'],
    ['toString', 'Archive'],
  ])('labels %s as %s', (eventType, label) => {
    expect(journalEventTypeLabel(eventType)).toBe(label)
  })

  it('knows only the registered types', () => {
    expect(JOURNAL_EVENT_TYPES.every(isJournalEventType)).toBe(true)
    expect(isJournalEventType('station.unknown.v1')).toBe(false)
    expect(isJournalEventType('constructor')).toBe(false)
  })
})
