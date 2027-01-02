import { t } from '@lingui/core/macro'
import { JOURNAL_EVENT_TYPES, type JournalEventType } from '@beltwork/contracts'

/** For an entry whose event type this build does not know. */
const UNKNOWN_JOURNAL_EVENT_TYPE_LABEL = t`Archive`

/** The filter on the journal page and the badge of an entry. */
const JOURNAL_EVENT_TYPE_LABELS: Readonly<Record<JournalEventType, string>> = {
  'station.building.construction.completed.v1': t`Construction`,
  'station.building.upgrade.finalize.v1': t`Upgrade`,
  'station.mining.rig.arrived.v1': t`Mining`,
  'station.mining.rig.returned.v1': t`Return`,
  'station.mining.trip.dropped.v1': t`Trip dropped`,
  'station.trade.trip.committed.v1': t`Trade launch`,
  'station.trade.trip.arrived.v1': t`Trade arrival`,
  'station.trade.trip.returned.v1': t`Trade return`,
  'station.contract.delivery.committed.v1': t`Delivery launch`,
  'station.contract.reward.received.v1': t`Contract reward`,
  'station.contract.delivery.returned.v1': t`Delivery return`,
  'station.help.sent.v1': t`Help sent`,
  'station.help.answered.v1': t`Help on its way`,
  'station.help.returned.v1': t`Help return`,
  'station.help.received.v1': t`Help received`,
  'station.inventory.discarded.v1': t`Discard`,
  'station.factory.first_cycle.finished.v1': t`Production`,
  'station.factory.batch.finished.v1': t`Batch finished`,
  'station.factory.blocked.v1': t`Factory blocked`,
  'station.constraint.slowdown.v1': t`Slowdown`,
  'station.constraint.over_capacity.v1': t`Over capacity`,
  'station.constraint.supply.v1': t`Supply`,
  'shop.purchase.received.v1': t`Store purchase`,
  'shop.gift.received.v1': t`Daily gift`,
  'station.vip.started.v1': t`VIP start`,
  'station.vip.ended.v1': t`VIP end`,
  'station.drift.arrived.v1': t`Drift`,
  'station.relocated.v1': t`Relocation`,
}

/** In the order of the contracts. */
export const JOURNAL_EVENT_TYPE_OPTIONS: readonly {
  readonly value: JournalEventType
  readonly label: string
}[] = JOURNAL_EVENT_TYPES.map((value) => ({ value, label: JOURNAL_EVENT_TYPE_LABELS[value] }))

/** The API types `event_type` as a plain string, since its column is free text. */
export function isJournalEventType(eventType: string): eventType is JournalEventType {
  return Object.hasOwn(JOURNAL_EVENT_TYPE_LABELS, eventType)
}

export function journalEventTypeLabel(eventType: string): string {
  return isJournalEventType(eventType)
    ? JOURNAL_EVENT_TYPE_LABELS[eventType]
    : UNKNOWN_JOURNAL_EVENT_TYPE_LABEL
}
