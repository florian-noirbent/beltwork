import type { StationSnapshotResponse } from '@beltwork/contracts'
import { discardGoods, type DiscardRefusal } from '@beltwork/domain'
import { discardJournalRecord } from '../application/discard-journal.js'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { idempotentSettleDeps } from './station-settlement.js'
import { readStationSnapshot } from './station.service.js'

/** Failure of an inventory command, answered by the error handler with its code. */
export class InventoryCommandError extends ApiError<'station_not_found' | DiscardRefusal['code']> {}

/** The goods a discard throws away. */
type DiscardInput = {
  resourceKey: string
  /** The most units to discard: the station discards what it holds when that is less. */
  amount: number
}

/**
 * Discards goods of the player's station (`POST /v1/station/inventory/discard`): settles the
 * station and applies `discardGoods` at the settle instant, in one transaction, under the station
 * lock. The settle then runs the factory start pass, which the freed storage may unblock, and the
 * same transaction writes the journal row of the discard (`discardJournalRecord`).
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Resource and units to discard.
 * @param idempotency The idempotency key of the request, or `null`. A repeated key discards
 *   nothing more and gets the stored snapshot of the first request.
 * @returns The snapshot after the discard, or the stored one of the key's first request.
 * @throws InventoryCommandError for a station that holds none of the resource, or a player without
 *   a station.
 */
export async function discardGoodsForPlayer(
  services: AppServices,
  playerId: string,
  input: DiscardInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const deps = idempotentSettleDeps(services)
  let discarded = 0
  const snapshot = await settleStationOfPlayerIdempotently(
    deps,
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      trigger: 'command',
      command: (state) => {
        const result = discardGoods(state, input.resourceKey, input.amount)
        if (!result.ok) {
          throw new InventoryCommandError(result.refusal.code)
        }
        discarded = result.discarded
        return result.state
      },
      idempotency,
    },
    async (tx, settled) => {
      await deps.journal.append(tx, settled.state, [
        discardJournalRecord(
          {
            resourceKey: input.resourceKey,
            amount: discarded,
            discardedAt: settled.state.lastSimulatedAt,
          },
          services.catalog,
        ),
      ])
      return readStationSnapshot(services, tx, settled)
    },
  )
  if (!snapshot) {
    throw new InventoryCommandError('station_not_found')
  }
  return snapshot
}
