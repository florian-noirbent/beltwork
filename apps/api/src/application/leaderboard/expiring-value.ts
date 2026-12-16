/** Options of {@link createExpiringValue}. */
export type ExpiringValueOptions<T> = {
  /** Computes the value. A rejection is passed to every caller that waited for it, and not kept. */
  readonly load: () => Promise<T>
  /** How long a value is served after its load started, in milliseconds, at least 0. */
  readonly ttlMs: number
  /** The current time, in milliseconds since the epoch: the injected clock. */
  readonly now: () => number
}

/**
 * A value computed on demand and kept for a fixed time: the cache of the net worth leaderboard
 * (ADR-0012, section 5).
 *
 * - The first `get` loads the value. Every `get` until `ttlMs` after that load started returns the
 *   same value, without loading.
 * - Callers that arrive while a load runs wait for that load, however long it takes: there is at
 *   most one load at a time.
 * - A load that fails is not kept: its callers get the error, and the next `get` loads again.
 *
 * The value lives in the memory of one process, so each API process keeps its own.
 *
 * @param options The load, the time to keep a value and the clock.
 * @returns A function that returns the current value.
 */
export function createExpiringValue<T>(options: ExpiringValueOptions<T>): () => Promise<T> {
  type Entry = { readonly value: Promise<T>; readonly loadedAt: number; running: boolean }
  let current: Entry | null = null

  return () => {
    const now = options.now()
    if (current !== null && (current.running || now - current.loadedAt < options.ttlMs)) {
      return current.value
    }
    const entry: Entry = { value: options.load(), loadedAt: now, running: true }
    current = entry
    void entry.value.then(
      () => {
        entry.running = false
      },
      () => {
        entry.running = false
        if (current === entry) {
          current = null
        }
      },
    )
    return entry.value
  }
}
