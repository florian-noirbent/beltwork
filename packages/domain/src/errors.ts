/**
 * Every code a domain rule can throw. Each new rule that throws adds its code here, and the API
 * must then decide how to answer it (`apps/api/src/errors/domain-error.ts`): the mapping table
 * there is a `Record` over this union, so it does not compile until the new code is placed.
 *
 * - `invalid_level`: a building level that is not a whole number of at least 1 was given to a
 *   rule that reads a level (`evaluateStat`, `constructionCost`, `constructionDurationMs`,
 *   `constructionBlockers`), or the build command (`buildStationBuilding`) was given a building
 *   whose `max_level` is below 1, so that level 1 is above its cap. Levels come from the database
 *   and `max_level` from the validated config, so this is a bug, not a player error.
 * - `invalid_prerequisite`: a building prerequisite that does not have the form
 *   `<building_id>:<level>` was given to a rule that parses it (`parsePrerequisite`). The catalog
 *   refuses such a config at boot, so this is a bug, not a player error.
 * - `invalid_hub_parameters`: the pricing parameters of a hub commodity are out of range (a target
 *   stock or a maximum stock that is not a whole number of at least 1, a base price or an
 *   elasticity that is not a finite number above zero, a spread outside `[0, 2)`), or a stock is
 *   not a whole number of at least zero. Parameters come from the validated config and stocks from
 *   the database, so this is a bug.
 * - `invalid_trade_input`: a trade line or a quote was given a quantity that is not a whole number
 *   of at least 1, a price limit that is not a whole number of at least zero, a commission rate
 *   outside `[0, 1)` (also when `saleCommissionRate` computes one from the Trade Dock rules), or the
 *   same commodity twice in one trip. The request contract and the config checks rule these out,
 *   so this is a bug too.
 * - `invalid_contract_input`: a contract or cycler rule was given an input out of range: an instant
 *   that is not a whole number of milliseconds or lies outside the week it is read in, an interval
 *   that is not a contract week, world bounds that are empty, an edge margin outside `[0, 500)`
 *   permille, a freighter that is not faster than the cycler, controller values or a predecessor
 *   contract that break their stated ranges, a budget below one reward, no delivery line, a
 *   delivery quantity that is not a whole number of at least 1, the same contract or resource twice
 *   in one delivery trip, contract state out of range, or a contribution that is not whole.
 *   Instants come from the injected clock and the stored week, the values from the validated
 *   config and the database, and the commit route checks the lines, so this is a bug too.
 * - `invalid_station_state`: a station aggregate breaks one of its invariants
 *   (`assertStationState`): an instant that is not a whole number of milliseconds, an upgrade that
 *   does not finish after it starts, buildings out of slot order or sharing an id or a type, a slot
 *   that is not a whole number of at least 1, a level that is not a whole number of at least 0, a
 *   building at level 0 that is not under construction or that has a factory job, an inventory
 *   amount that is not a whole number of at least zero, or a factory job that breaks an invariant of `assertFactoryJob` (a
 *   count that is not whole, a batch target passed, a remainder outside `[0, 1000)`, a cycle that is
 *   not whole milliseconds, an unknown blocked reason, or a job left `pending` without the start
 *   pass). The simulation also throws it for a factory job whose blueprint the station rules do not
 *   run in its building, which the settle removes with `removeUnrunnableFactoryJobs` after the load,
 *   the upgrade command (`upgradeStationBuilding`) and the cancel command
 *   (`cancelStationConstruction`) for a building whose type has no definition, and the cancel
 *   command for a job that finished by the settle instant, which a settled state does not hold.
 *   The state comes from the database or from a domain rule, so this is a bug.
 * - `invalid_quantity`: a quantity rule (`toQuantity`, `addQuantities`, `subtractQuantities`,
 *   `consumeContinuously`) was given or would produce an amount that is not a whole number of
 *   units from 0 to `Number.MAX_SAFE_INTEGER`, a consumption remainder outside `[0, 1 000 000)`, or
 *   a rate or a duration that is not a whole number of at least zero. Amounts come from the
 *   database, whose column holds only such values, and from rules that check before they take
 *   units, so this is a bug.
 * - `invalid_simulation_interval`: `simulateStation` was asked to simulate a station from an
 *   instant other than its `lastSimulatedAt`, or to an instant that is not a whole number of
 *   milliseconds or lies before the start. The settle sequence simulates from the stored
 *   `lastSimulatedAt` to `max(lastSimulatedAt, effectiveAt)` (ADR-0003, section 2), so this is a
 *   bug.
 * - `invalid_ledger_transaction`: a ledger transaction was refused by `ledgerPostings`: no movement,
 *   an amount that is not a whole number of at least 1, an account that is unknown, that a movement
 *   both leaves and reaches, or whose kind the entry kind does not allow on that side, a player
 *   account whose player was deleted, or player accounts of more than one player. Every caller builds
 *   its movements from the rules of its feature and the accounts it read, so this is a bug.
 * - `invalid_mining_operation`: a mining operation breaks one of its invariants
 *   (`assertMiningOperation`): a phase that is not one of `MINING_PHASES`, an instant that is not a
 *   whole number of milliseconds, a quantity that is not a whole number of at least zero, units
 *   mined above the target, or a completed operation that is not in the phase `returning`; or a
 *   transition was applied to an operation in another phase, or a recall to a completed operation.
 *   Operations come from the database and change only through the transitions, and every caller
 *   checks the phase first, so this is a bug.
 * - `no_valid_position`: `findPointWithFallback` found no position that meets its required rules
 *   (the keep-out distance around the hubs) within its attempts. The config check
 *   `hub-distance-leaves-room` keeps at least half of the world's positions outside the hub disks, so with
 *   thousands of attempts this does not happen with a valid config: it is a bug.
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

/** A code from `DOMAIN_ERROR_CODES`. */
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number]

/**
 * A rule of the domain refused its input. It carries a stable `code` and nothing about HTTP: the
 * API maps the code to an `ApiError` code at its HTTP edge, and a code it does not map answers
 * `500 internal_error`.
 *
 * @example
 * throw new DomainError('invalid_level', 'level must be a whole number of at least 1, got 0')
 */
export class DomainError<Code extends DomainErrorCode = DomainErrorCode> extends Error {
  /** Machine-readable reason, from `DOMAIN_ERROR_CODES`. */
  readonly code: Code

  /**
   * @param code Reason of the failure.
   * @param message Description for logs. Never sent to a client.
   */
  constructor(code: Code, message: string = code) {
    super(message)
    this.name = new.target.name
    this.code = code
  }
}

/**
 * Checks whether a thrown value is a `DomainError`.
 *
 * @param error Any thrown value.
 * @returns `true` for a `DomainError` or one of its subclasses.
 */
export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError
}
