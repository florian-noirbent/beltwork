import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../db/client.js'

/**
 * The PostgreSQL channel of the live updates (ADR-0014): the adapters that write a player's journal
 * or a hub's prices send a `NOTIFY` on it, in the transaction of the write, and the API processes
 * `LISTEN` to it (`PgLiveUpdateListener`) and push an event to the open streams
 * (`LiveUpdateStreams`). PostgreSQL delivers a notification only when its transaction commits, so a
 * rolled-back write is never announced, and it delivers the same payload sent twice in one
 * transaction once.
 */
export const LIVE_UPDATE_CHANNEL = 'beltwork_live_updates'

/**
 * What a notification announces:
 *
 * - `journal`: rows were added to the journal of the player `playerId`.
 * - `hub_prices`: the stock or the parameters of a commodity of the hub `hubId` changed.
 *
 * It names what changed and carries no game state: the browser reads the state through the
 * usual routes, which check the session.
 */
export type LiveUpdate =
  | { readonly kind: 'journal'; readonly playerId: string }
  | { readonly kind: 'hub_prices'; readonly hubId: string }

/** The payload of a notification on the wire: JSON, far below the 8000-byte limit of `NOTIFY`. */
const liveUpdatePayloadSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('journal'), player_id: z.string().min(1) }),
  z.strictObject({ kind: z.literal('hub_prices'), hub_id: z.string().min(1) }),
])

/**
 * Encodes a live update as the payload of a notification.
 *
 * @param update The update.
 * @returns The JSON payload.
 */
export function encodeLiveUpdate(update: LiveUpdate): string {
  return JSON.stringify(
    update.kind === 'journal'
      ? { kind: update.kind, player_id: update.playerId }
      : { kind: update.kind, hub_id: update.hubId },
  )
}

/**
 * Decodes the payload of a notification.
 *
 * @param payload The payload, as `pg` gives it.
 * @returns The update, or `null` when the payload is not one `encodeLiveUpdate` writes.
 */
export function decodeLiveUpdate(payload: string | undefined): LiveUpdate | null {
  if (payload === undefined) {
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(payload)
  } catch {
    return null
  }
  const parsed = liveUpdatePayloadSchema.safeParse(json)
  if (!parsed.success) {
    return null
  }
  return parsed.data.kind === 'journal'
    ? { kind: 'journal', playerId: parsed.data.player_id }
    : { kind: 'hub_prices', hubId: parsed.data.hub_id }
}

/**
 * Announces a live update on `LIVE_UPDATE_CHANNEL`, in the caller's transaction: listeners receive
 * it when the transaction commits, and never when it rolls back.
 *
 * @param tx Transaction of the write that the update announces.
 * @param update The update.
 */
export async function notifyLiveUpdate(tx: Tx, update: LiveUpdate): Promise<void> {
  await tx.execute(sql`select pg_notify(${LIVE_UPDATE_CHANNEL}, ${encodeLiveUpdate(update)})`)
}
