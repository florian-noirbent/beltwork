/**
 * Accounts of the double-entry ledger (ADR-0008, section 2). Each balance lives in one account, and
 * the kind of an account says who owns it and whether its balance may go below zero.
 */

/**
 * Every account kind, players' first:
 *
 * - `wallet`: what a player can spend. One per player.
 * - `transit`: what a player has been credited at a commit and cannot spend yet. One per player.
 * - `hub`: pays for what a trading hub buys and receives what it sells. One per hub.
 * - `contract`: pays the rewards of the contracts one hub issues. One per issuing hub.
 * - `treasury`: pays the starting grant. One in the world.
 */
export const ACCOUNT_KINDS = ['wallet', 'transit', 'hub', 'contract', 'treasury'] as const

/** A kind from `ACCOUNT_KINDS`. */
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

/** The kinds a player owns. Their balance never goes below zero. */
export const PLAYER_ACCOUNT_KINDS = ['wallet', 'transit'] as const satisfies readonly AccountKind[]

/** A kind from `PLAYER_ACCOUNT_KINDS`. */
export type PlayerAccountKind = (typeof PLAYER_ACCOUNT_KINDS)[number]

/**
 * The system accounts: the world owns them, and their balance may go below zero. A negative
 * balance is what the account has paid out to players, net of what it took back.
 */
export const SYSTEM_ACCOUNT_KINDS = [
  'hub',
  'contract',
  'treasury',
] as const satisfies readonly AccountKind[]

/** A kind from `SYSTEM_ACCOUNT_KINDS`. */
export type SystemAccountKind = (typeof SYSTEM_ACCOUNT_KINDS)[number]

/**
 * Checks whether an account kind is a system kind.
 *
 * @param kind Any account kind.
 * @returns `true` for `hub`, `contract` and `treasury`.
 */
export function isSystemAccountKind(kind: AccountKind): kind is SystemAccountKind {
  return (SYSTEM_ACCOUNT_KINDS as readonly AccountKind[]).includes(kind)
}

/**
 * Checks whether an account kind belongs to a player.
 *
 * @param kind Any account kind.
 * @returns `true` for `wallet` and `transit`.
 */
export function isPlayerAccountKind(kind: AccountKind): kind is PlayerAccountKind {
  return !isSystemAccountKind(kind)
}

/**
 * What the ledger needs to know of an account to check a movement: its id, its kind and, for a
 * player account, its owner.
 */
export interface LedgerAccount {
  readonly id: string
  readonly kind: AccountKind
  /**
   * The player who owns a `wallet` or `transit` account. `null` for a system account, and for a
   * player account whose player was deleted: the account and its entries stay, so the ledger stays
   * whole, and nothing can move credits to or from it any more.
   */
  readonly playerId: string | null
}
