/**
 * The scope columns of a `domain_events` row. The scope decides which lock the event processor
 * takes before it claims the row (ADR-0003, section 5): the station lock for a station-scoped
 * event, none for a world-scoped one. The table's check constraint `domain_events_scope_chk`
 * accepts exactly the two shapes built here, so every insert spreads one of them into its values.
 */
export type DomainEventScopeColumns =
  | { scopeType: 'station'; scopeId: string; stationId: string }
  | { scopeType: 'world'; scopeId: null; stationId: null }

/**
 * Scope columns of an event that belongs to one station. `scope_id` and `station_id` both hold
 * the station id: `station_id` carries the foreign key that deletes the event with its station.
 *
 * @param stationId Station the event applies to.
 * @returns Values for `scope_type`, `scope_id` and `station_id`.
 */
export function stationEventScope(stationId: string): DomainEventScopeColumns {
  return { scopeType: 'station', scopeId: stationId, stationId }
}

/**
 * Scope columns of an event that belongs to no station, such as the opening of a contract week.
 * Its handler runs without a station lock and must never take one.
 */
export const WORLD_EVENT_SCOPE: DomainEventScopeColumns = {
  scopeType: 'world',
  scopeId: null,
  stationId: null,
}
