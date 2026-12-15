import type { AccountKind, PlayerAccountKind, SystemAccountKind } from './accounts.js'

/**
 * Entry kinds of the ledger and their tags (ADR-0008, section 4). Every movement of credits has a
 * kind, and every kind has exactly one tag, which states its direction:
 *
 * - a `faucet` moves credits from a system account to a player account;
 * - a `sink` moves credits from a player account to a system account;
 * - a `transfer` moves credits between two accounts of the same player.
 *
 * The money supply (the sum of every wallet and transit balance) therefore grows by the faucet
 * movements, shrinks by the sink movements and does not change with a transfer.
 */

/** Every entry kind of the MVP, in the order of the table of ADR-0008, section 4. */
export const LEDGER_ENTRY_KINDS = [
  'starting_grant',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const

/** A kind from `LEDGER_ENTRY_KINDS`. */
export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number]

/** Every tag, in the order faucets, sinks, transfers. */
export const LEDGER_ENTRY_TAGS = ['faucet', 'sink', 'transfer'] as const

/** A tag from `LEDGER_ENTRY_TAGS`. */
export type LedgerEntryTag = (typeof LEDGER_ENTRY_TAGS)[number]

/** The accounts a faucet movement may leave and reach. */
interface FaucetRule {
  readonly tag: 'faucet'
  readonly from: readonly SystemAccountKind[]
  readonly to: readonly PlayerAccountKind[]
}

/** The accounts a sink movement may leave and reach. */
interface SinkRule {
  readonly tag: 'sink'
  readonly from: readonly PlayerAccountKind[]
  readonly to: readonly SystemAccountKind[]
}

/** The accounts a transfer may leave and reach: two accounts of one player. */
interface TransferRule {
  readonly tag: 'transfer'
  readonly from: readonly PlayerAccountKind[]
  readonly to: readonly PlayerAccountKind[]
}

/**
 * The tag of an entry kind and the account kinds its movements may leave (`from`) and reach
 * (`to`). The type of `from` and `to` follows from the tag, so a faucet that would leave a player
 * account, or a sink that would reach one, does not compile.
 */
export type LedgerEntryKindRule = FaucetRule | SinkRule | TransferRule

/**
 * One rule for each kind of `Kind`. A mapped type, so an object that lacks the rule of one kind
 * does not compile.
 */
export type LedgerEntryKindRules<Kind extends string = LedgerEntryKind> = {
  readonly [K in Kind]: LedgerEntryKindRule
}

/**
 * The rule of every entry kind (ADR-0008, section 4). Its type requires one rule per kind, so a
 * kind added to `LEDGER_ENTRY_KINDS` without a tag does not compile.
 */
export const LEDGER_ENTRY_KIND_RULES: LedgerEntryKindRules = {
  starting_grant: { tag: 'faucet', from: ['treasury'], to: ['wallet'] },
  hub_sale: { tag: 'faucet', from: ['hub'], to: ['transit'] },
  contract_reward: { tag: 'faucet', from: ['contract'], to: ['transit'] },
  hub_purchase: { tag: 'sink', from: ['transit', 'wallet'], to: ['hub'] },
  commission: { tag: 'sink', from: ['transit'], to: ['hub'] },
  transit_release: { tag: 'transfer', from: ['transit'], to: ['wallet'] },
}

/**
 * The tag of an entry kind.
 *
 * @param kind Entry kind.
 * @returns `faucet`, `sink` or `transfer`.
 */
export function ledgerEntryTag(kind: LedgerEntryKind): LedgerEntryTag {
  return LEDGER_ENTRY_KIND_RULES[kind].tag
}

/**
 * Whether a movement of a kind may leave one account kind and reach another.
 *
 * @param kind Entry kind of the movement.
 * @param from Kind of the account the credits leave.
 * @param to Kind of the account the credits reach.
 * @returns `true` when the rule of `kind` lists both.
 */
export function isAllowedMovement(
  kind: LedgerEntryKind,
  from: AccountKind,
  to: AccountKind,
): boolean {
  const rule = LEDGER_ENTRY_KIND_RULES[kind]
  return (
    (rule.from as readonly AccountKind[]).includes(from) &&
    (rule.to as readonly AccountKind[]).includes(to)
  )
}

/**
 * How a movement changes the money supply: plus its amount for a faucet, minus its amount for a
 * sink, nothing for a transfer.
 *
 * @param kind Entry kind of the movement.
 * @param amount Credits moved, at least 1.
 * @returns The change of the money supply.
 */
export function moneySupplyChange(kind: LedgerEntryKind, amount: number): number {
  switch (ledgerEntryTag(kind)) {
    case 'faucet':
      return amount
    case 'sink':
      return -amount
    case 'transfer':
      return 0
  }
}
