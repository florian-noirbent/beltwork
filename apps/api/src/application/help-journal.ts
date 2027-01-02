import type { HelpTrip } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/** For the sender. The return of the freighter writes its own row. */
export function helpSentJournalRecord(
  trip: HelpTrip,
  receiverName: string,
  reputation: number,
  catalog: GameCatalog,
): StationJournalRecord {
  return {
    eventType: 'station.help.sent.v1',
    importance: 'info',
    description: `Freighter left with a help crate for ${receiverName}: ${goodsOf(trip, catalog)}. Belt reputation +${reputation.toLocaleString('en-US')}.`,
    occurredAt: trip.launchedAt,
    metadata: { ...tripMetadata(trip), receiver_name: receiverName, reputation },
  }
}

/** For the receiver. The arrival of the crate writes its own row. */
export function helpAnsweredJournalRecord(
  trip: HelpTrip,
  senderName: string,
  catalog: GameCatalog,
): StationJournalRecord {
  return {
    eventType: 'station.help.answered.v1',
    importance: 'important',
    description: `${senderName} sends your help crate: ${goodsOf(trip, catalog)}.`,
    occurredAt: trip.launchedAt,
    metadata: { ...tripMetadata(trip), sender_name: senderName },
  }
}

function goodsOf(trip: HelpTrip, catalog: GameCatalog): string {
  return formatJournalResourceList(
    catalog,
    trip.lines.map((line) => [line.resourceId, line.quantity]),
  )
}

function tripMetadata(trip: HelpTrip): Record<string, unknown> {
  return {
    help_request_id: trip.helpRequestId,
    arrive_at: new Date(trip.arriveAt).toISOString(),
    resources: trip.lines.map((line) => ({
      resource_key: line.resourceId,
      amount: line.quantity,
    })),
  }
}
