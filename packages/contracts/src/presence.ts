/**
 * Sent with the value `1` by a page that nobody uses, whose requests come from timers and live
 * updates. Such a request is no connection of the player (ADR-0014, Consequences). In lower case, as
 * Node reports header names.
 */
export const PLAYER_IDLE_HEADER = 'x-player-idle'
