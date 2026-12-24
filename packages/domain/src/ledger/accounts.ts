/**
 * The account kinds, players' first (ADR-0008, section 2):
 *
 * - `wallet`: what a player can spend. One per player.
 * - `transit`: credited at a commit and not spendable yet. One per player.
 * - `hub`: pays for what a hub buys and receives what it sells. One per hub.
 * - `contract`: pays the rewards of a hub's contracts. One per issuing hub.
 * - `treasury`: pays the starting grant. One in the world.
 */
export const ACCOUNT_KINDS = ['wallet', 'transit', 'hub', 'contract', 'treasury'] as const

export type AccountKind = (typeof ACCOUNT_KINDS)[number]

/** Their balance never goes below zero. */
export const PLAYER_ACCOUNT_KINDS = ['wallet', 'transit'] as const satisfies readonly AccountKind[]

export type PlayerAccountKind = (typeof PLAYER_ACCOUNT_KINDS)[number]

/** Owned by the world. Their balance may go below zero. */
const SYSTEM_ACCOUNT_KINDS = [
  'hub',
  'contract',
  'treasury',
] as const satisfies readonly AccountKind[]

export type SystemAccountKind = (typeof SYSTEM_ACCOUNT_KINDS)[number]

export function isSystemAccountKind(kind: AccountKind): kind is SystemAccountKind {
  return (SYSTEM_ACCOUNT_KINDS as readonly AccountKind[]).includes(kind)
}

export function isPlayerAccountKind(kind: AccountKind): kind is PlayerAccountKind {
  return !isSystemAccountKind(kind)
}

export interface LedgerAccount {
  readonly id: string
  readonly kind: AccountKind
  /**
   * `null` for a system account, and for an account whose player was deleted: nothing can move
   * credits to or from it any more.
   */
  readonly playerId: string | null
}
