import type { DomainError, DomainErrorCode } from '@beltwork/domain'
import { ApiError, type PlainErrorCode } from './api-error.js'

type DomainMappedApiErrorCode = PlainErrorCode

/** `null` for a code that can only be a bug. */
export type DomainErrorApiCodes = Readonly<Record<DomainErrorCode, DomainMappedApiErrorCode | null>>

/**
 * How the HTTP edge answers each code of `@beltwork/domain`. It covers every `DomainErrorCode`, so
 * a new one does not compile until it is placed here.
 *
 * `null` answers `500 internal_error` with a log line: config checks, request contracts or database
 * rules already keep such an input away from the domain.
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

/** The result still goes through the contract check of `registerContractRoute`. */
export function apiErrorFromDomainError(
  error: DomainError,
  table: DomainErrorApiCodes = DOMAIN_ERROR_API_CODES,
): ApiError | undefined {
  const code = table[error.code]
  return code === null ? undefined : new ApiError(code)
}
