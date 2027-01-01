import type { IncomingCrate, StationState } from '@beltwork/domain'
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { helpRequests, players } from '../db/schema.js'

/** The help crates on their way to the player. The send of a crate writes its row. */
export async function loadIncomingCrates(tx: Tx, playerId: string): Promise<IncomingCrate[]> {
  const rows = await tx
    .select({
      id: helpRequests.id,
      arriveAt: helpRequests.arriveAt,
      senderName: players.displayName,
      resources: helpRequests.resources,
    })
    .from(helpRequests)
    .leftJoin(players, eq(players.id, helpRequests.senderPlayerId))
    .where(
      and(
        eq(helpRequests.playerId, playerId),
        isNotNull(helpRequests.sentAt),
        isNull(helpRequests.receivedAt),
      ),
    )
    .orderBy(asc(helpRequests.arriveAt), asc(helpRequests.id))
  return rows.flatMap(({ id, arriveAt, senderName, resources }) =>
    arriveAt === null
      ? []
      : [
          {
            id,
            arriveAt: arriveAt.getTime(),
            senderName,
            cargo: new Map(resources.map((line) => [line.resource_key, line.amount])),
          },
        ],
  )
}

/** Dates the crates that have left the state, which their arrival does. */
export async function saveReceivedCrates(
  tx: Tx,
  loaded: StationState,
  next: StationState,
  receivedAt: Date,
): Promise<void> {
  const waiting = new Set(next.incomingCrates.map((crate) => crate.id))
  const received = loaded.incomingCrates.filter((crate) => !waiting.has(crate.id))
  if (received.length === 0) {
    return
  }
  await tx
    .update(helpRequests)
    .set({ receivedAt })
    .where(
      inArray(
        helpRequests.id,
        received.map((crate) => crate.id),
      ),
    )
}
