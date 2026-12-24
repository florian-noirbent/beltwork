/**
 * Every code a domain rule can throw. All of them mean a bug: the config checks, the request
 * contracts and the database rule such input out. The API maps each code in
 * `apps/api/src/errors/domain-error.ts`, which does not compile until a new code is placed.
 */
export const DOMAIN_ERROR_CODES = [
  'invalid_level',
  'invalid_prerequisite',
  'invalid_hub_parameters',
  'invalid_trade_input',
  'invalid_contract_input',
  'invalid_station_state',
  'invalid_quantity',
  'invalid_simulation_interval',
  'invalid_ledger_transaction',
  'invalid_mining_operation',
  'no_valid_position',
] as const

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number]

/** A rule of the domain refused its input. The API maps the code to an HTTP answer. */
export class DomainError<Code extends DomainErrorCode = DomainErrorCode> extends Error {
  readonly code: Code

  constructor(code: Code, message: string = code) {
    super(message)
    this.name = new.target.name
    this.code = code
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError
}
