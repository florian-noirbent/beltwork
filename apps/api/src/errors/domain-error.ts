import type { INVALID_PAYLOAD_ERROR_CODE } from '@beltwork/contracts'
import type { DomainError, DomainErrorCode } from '@beltwork/domain'
import { ApiError, type ThrowableErrorCode } from './api-error.js'

/** An `ApiError` code a domain code can map to: any throwable code that needs no `details`. */
export type DomainMappedApiErrorCode = Exclude<
  ThrowableErrorCode,
  typeof INVALID_PAYLOAD_ERROR_CODE
>

/** For each domain code, the `ApiError` code it answers, or `null` when it can only be a bug. */
export type DomainErrorApiCodes = Readonly<Record<DomainErrorCode, DomainMappedApiErrorCode | null>>

/**
 * How the HTTP edge answers each code of `@beltwork/domain`. The table covers every
 * `DomainErrorCode`, so a new domain code does not compile until it is placed here.
 *
 * A code mapped to `null` answers `500 internal_error`, with a log line: the domain refused an
 * input that the API should never have passed it.
 *
 * - `invalid_level`: building levels come from the database and are whole numbers of at least 1.
 * - `invalid_prerequisite`: building prerequisites come from the catalog, which checks their form
 *   at boot.
 * - `invalid_hub_parameters`: hub parameters come from the validated config and hub stocks from the
 *   database.
 * - `invalid_trade_input`: the request contracts accept only whole positive quantities, whole
 *   non-negative limits and one line per commodity, and commission rates come from the config.
 * - `invalid_contract_input`: instants come from the injected clock and the stored contract week,
 *   the controller and cycler values from the validated config and contract state from the
 *   database. The request contracts accept only whole positive quantities and one line per
 *   contract, and the delivery use case (`P6-18`) refuses one resource twice before it quotes.
 * - `invalid_station_state`: the station aggregate is read from the database and changed only by
 *   domain rules, so a broken invariant is a bug.
 * - `invalid_quantity`: amounts come from the database, whose `bigint` columns hold only whole
 *   numbers checked to be at least zero and safe integers, and the rules check that units are there
 *   before they take them.
 * - `invalid_simulation_interval`: the settle sequence simulates a station from its stored
 *   `lastSimulatedAt` to an instant that is never earlier (ADR-0003, section 2).
 * - `invalid_ledger_transaction`: every ledger transaction is built by the API from the rules of
 *   its feature and the accounts it read under its locks (`DrizzleLedger.post`).
 * - `invalid_mining_operation`: mining operations are read from the database and changed only by
 *   the transitions of the domain, and the mining service and handlers check an operation's phase
 *   before they apply one.
 * - `no_valid_position`: the required placement rules come from the validated config, whose
 *   `hub-distance-leaves-room` check leaves at least half of the world's positions open to placement.
 */
export const DOMAIN_ERROR_API_CODES: DomainErrorApiCodes = {
  invalid_level: null,
  invalid_prerequisite: null,
  invalid_hub_parameters: null,
  invalid_trade_input: null,
  invalid_contract_input: null,
  invalid_station_state: null,
  invalid_quantity: null,
  invalid_simulation_interval: null,
  invalid_ledger_transaction: null,
  invalid_mining_operation: null,
  no_valid_position: null,
}

/**
 * Turns a domain error into the `ApiError` the route answers, at the HTTP edge
 * (`registerContractRoute`). The result still goes through the contract check of
 * `registerContractRoute`, so a mapped code the route does not declare answers `500` as well.
 *
 * @param error Error thrown by a domain rule.
 * @param table Code mapping. Tests pass their own; the API uses `DOMAIN_ERROR_API_CODES`.
 * @returns The `ApiError`, or `undefined` when the code maps to `null`.
 */
export function apiErrorFromDomainError(
  error: DomainError,
  table: DomainErrorApiCodes = DOMAIN_ERROR_API_CODES,
): ApiError | undefined {
  const code = table[error.code]
  return code === null ? undefined : new ApiError(code)
}
