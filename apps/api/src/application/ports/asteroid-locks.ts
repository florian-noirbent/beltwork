import type { StationState } from '@beltwork/domain'

/** The asteroids whose units a settle may move. Every method runs in the settle's transaction. */
export interface AsteroidLocks<TTx> {
  /**
   * Locks the asteroids in ascending id, after the station lock (ADR-0003, section 5), and reads
   * them with the player's scans. A settle calls it at most once, so that two settles cannot wait
   * for each other.
   */
  lock(
    tx: TTx,
    playerId: string,
    asteroidIds: readonly string[],
  ): Promise<StationState['asteroids']>

  /**
   * Writes the asteroids that differ and what the player now knows of them, and asks for a belt
   * top-up for each one that a launch emptied.
   */
  save(
    tx: TTx,
    playerId: string,
    locked: StationState['asteroids'],
    next: StationState['asteroids'],
  ): Promise<void>
}
