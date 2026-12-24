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

class InventoryCommandError extends ApiError<'station_not_found' | DiscardRefusal['code']> {}

type DiscardInput = {
  resourceKey: string
  /** The station discards what it holds when that is less. */
  amount: number
}

/** The settle then runs the factory start pass, which the freed storage may unblock. */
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
