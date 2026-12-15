import { ApiError } from '../errors/api-error.js'
import type { IdempotencyKeys } from './ports/idempotency-keys.js'
import {
  settleStation,
  settleStationOfPlayer,
  type SettledStation,
  type SettleStationDeps,
  type SettleStationRequest,
} from './settle-station.js'

/**
 * The idempotency key of a command request, as the HTTP layer read it (`http/idempotency.ts`).
 * `T` is the response of the command.
 */
export type IdempotentRequest<T> = {
  /** The key the client sent. */
  readonly key: string
  /** The route of the command, as `"<METHOD> <path pattern>"`. */
  readonly route: string
  /**
   * Fingerprint of the request: equal for two requests to the same route with the same inputs,
   * different otherwise.
   */
  readonly requestHash: string
  /**
   * Checks a stored response before it is sent again, and returns it typed. It throws when the
   * stored value is not a response of the command, which only a change of the response format
   * between the two requests can cause.
   */
  readonly parseResponse: (stored: unknown) => T
}

/** `422 idempotency_key_reused`: the player already used the key for another request. */
export class IdempotencyKeyReusedError extends ApiError<'idempotency_key_reused'> {
  constructor() {
    super('idempotency_key_reused')
  }
}

/** The settle ports and the store of idempotency keys. */
export type IdempotentSettleDeps<TTx> = SettleStationDeps<TTx> & {
  readonly idempotencyKeys: IdempotencyKeys<TTx>
}

/**
 * A command on a player's station, with the idempotency key of its request, if any. `TTx` is the
 * adapters' transaction, for a command preparation.
 */
export type IdempotentSettleRequest<T, TTx = never> = Omit<
  SettleStationRequest<TTx>,
  'stationId'
> & {
  readonly playerId: string
  /** The key of the request, or `null` when the client sent none. */
  readonly idempotency: IdempotentRequest<T> | null
}

/**
 * Runs a command on a player's station at most once per idempotency key: the settle sequence of
 * {@link settleStationOfPlayer}, with the key checked and stored in the same transaction.
 *
 * Without a key it is `settleStationOfPlayer`. With a key, in one transaction:
 *
 * 1. it finds the player's station and takes the station lock (ADR-0003, section 4), which covers
 *    the player's idempotency keys;
 * 2. it reads the key. A key stored for the same request answers with the stored response: the
 *    station is neither settled nor changed. A key stored for another request throws
 *    {@link IdempotencyKeyReusedError}.
 * 3. An unused key runs the settle with the command, then `andThen`, and stores the response
 *    under the key before the commit.
 *
 * Two requests with one key therefore run one after the other on the station lock, and the
 * second finds the key the first committed. A command that is refused, or a player without a
 * station, stores nothing: the transaction rolls back, and the same key may be sent again.
 *
 * The station lock is taken before the settle takes it again; a second `lockStation` in the same
 * transaction waits for nothing (`StationTransactions`). The idempotency row takes no lock of its
 * own, so it has no place in the lock order of ADR-0003, section 5.
 *
 * @param deps Settle ports and the key store.
 * @param request Player, effective time, trigger, command and key.
 * @param andThen Work to run after the settle, in its transaction; its result is the response.
 * @returns The response, first or stored, or `null` when the player has no station.
 * @throws IdempotencyKeyReusedError when the key was used for another request.
 * @throws What the command, `andThen` or `parseResponse` throws, after the transaction rolled back.
 */
export async function settleStationOfPlayerIdempotently<TTx, T>(
  deps: IdempotentSettleDeps<TTx>,
  request: IdempotentSettleRequest<T, TTx>,
  andThen: (tx: TTx, settled: SettledStation) => Promise<T>,
): Promise<T | null> {
  const { idempotency, playerId, ...settle } = request
  if (idempotency === null) {
    return settleStationOfPlayer(deps, { ...settle, playerId }, andThen)
  }

  return deps.transactions.run(async (tx) => {
    const stationId = await deps.stations.findStationIdOfPlayer(tx, playerId)
    if (stationId === null || !(await deps.transactions.lockStation(tx, stationId))) {
      return null
    }

    const stored = await deps.idempotencyKeys.find(tx, playerId, idempotency.key)
    if (stored !== null) {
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
    await deps.idempotencyKeys.save(tx, {
      playerId,
      key: idempotency.key,
      route: idempotency.route,
      requestHash: idempotency.requestHash,
      response,
      createdAt: settle.effectiveAt,
    })
    return response
  })
}
