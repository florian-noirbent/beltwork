import { ApiError } from '../errors/api-error.js'
import type { IdempotencyKeys } from './ports/idempotency-keys.js'
import {
  settleStation,
  settleStationOfPlayer,
  type SettledStation,
  type SettleStationDeps,
  type SettleStationRequest,
} from './settle-station.js'

/** As the HTTP layer read it (`http/idempotency.ts`). */
export type IdempotentRequest<T> = {
  readonly key: string
  /** `"<METHOD> <path pattern>"` */
  readonly route: string
  /** Equal for two requests to the same route with the same inputs. */
  readonly requestHash: string
  /**
   * Throws when the stored value is not a response of the command, which only a change of the
   * response format can cause.
   */
  readonly parseResponse: (stored: unknown) => T
}

/** The player already used the key for another request. */
export class IdempotencyKeyReusedError extends ApiError<'idempotency_key_reused'> {
  constructor() {
    super('idempotency_key_reused')
  }
}

export type IdempotentSettleDeps<TTx> = SettleStationDeps<TTx> & {
  readonly idempotencyKeys: IdempotencyKeys<TTx>
}

/** `TTx` is the adapters' transaction, for a command preparation. */
type IdempotentSettleRequest<T, TTx = never> = Omit<SettleStationRequest<TTx>, 'stationId'> & {
  readonly playerId: string
  /** `null` when the client sent none. */
  readonly idempotency: IdempotentRequest<T> | null
  /**
   * For a command that changes the station of another player too: takes every station lock of the
   * transaction, in ascending id, before anything else (ADR-0003, section 5).
   */
  readonly lockStations?: (tx: TTx, stationId: string) => Promise<void>
}

/**
 * Runs a command at most once per idempotency key. The key is read under the station lock and
 * stored in the transaction of the command, so two requests with one key run one after the other
 * and the second gets the stored response. A refused command stores nothing, so its key may be sent
 * again.
 */
export async function settleStationOfPlayerIdempotently<TTx, T>(
  deps: IdempotentSettleDeps<TTx>,
  request: IdempotentSettleRequest<T, TTx>,
  andThen: (tx: TTx, settled: SettledStation) => Promise<T>,
): Promise<T | null> {
  const { idempotency, playerId, lockStations, ...settle } = request
  if (idempotency === null && lockStations === undefined) {
    return settleStationOfPlayer(deps, { ...settle, playerId }, andThen)
  }

  return deps.transactions.run(async (tx) => {
    const stationId = await deps.stations.findStationIdOfPlayer(tx, playerId)
    if (stationId === null) {
      return null
    }
    await lockStations?.(tx, stationId)
    if (!(await deps.transactions.lockStation(tx, stationId))) {
      return null
    }

    const stored =
      idempotency === null ? null : await deps.idempotencyKeys.find(tx, playerId, idempotency.key)
    if (idempotency !== null && stored !== null) {
      if (stored.requestHash !== idempotency.requestHash) {
        throw new IdempotencyKeyReusedError()
      }
      return idempotency.parseResponse(stored.response)
    }

    const settled = await settleStation(deps, tx, { ...settle, stationId })
    if (settled === null) {
      return null
    }
    const response = await andThen(tx, settled)
    if (idempotency !== null) {
      await deps.idempotencyKeys.save(tx, {
        playerId,
        key: idempotency.key,
        route: idempotency.route,
        requestHash: idempotency.requestHash,
        response,
        createdAt: settle.effectiveAt,
      })
    }
    return response
  })
}
