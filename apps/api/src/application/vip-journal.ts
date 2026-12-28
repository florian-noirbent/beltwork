import type { StationJournalRecord } from './ports/station-journal.js'

export function vipStartedRecord(occurredAt: number): StationJournalRecord {
  return {
    eventType: 'station.vip.started.v1',
    importance: 'important',
    description: 'VIP started. Thank you for supporting the game.',
    occurredAt,
    metadata: {},
  }
}

export function vipEndedRecord(occurredAt: number): StationJournalRecord {
  return {
    eventType: 'station.vip.ended.v1',
    importance: 'important',
    description: 'Your VIP time is over.',
    occurredAt,
    metadata: {},
  }
}
