/**
 * The scope decides which lock the event processor takes first (ADR-0003, section 5). The table
 * accepts exactly the two shapes built here.
 */
type DomainEventScopeColumns =
  | { scopeType: 'station'; scopeId: string; stationId: string }
  | { scopeType: 'world'; scopeId: null; stationId: null }

/** `station_id` carries the foreign key that deletes the event with its station. */
export function stationEventScope(stationId: string): DomainEventScopeColumns {
  return { scopeType: 'station', scopeId: stationId, stationId }
}

/** The handler runs without a station lock and must never take one. */
export const WORLD_EVENT_SCOPE: DomainEventScopeColumns = {
  scopeType: 'world',
  scopeId: null,
  stationId: null,
}
