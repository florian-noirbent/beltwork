import type { AccountKind, PlayerAccountKind, SystemAccountKind } from './accounts.js'

/**
 * The entry kinds of the ledger (ADR-0008, section 4). A `faucet` moves credits from a system
 * account to a player, a `sink` the other way, and a `transfer` between two accounts of one player.
 * Only faucets and sinks change the money supply.
 */

export const LEDGER_ENTRY_KINDS = [
  'starting_grant',
  'shop_grant',
  'daily_gift',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const

export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number]

export const LEDGER_ENTRY_TAGS = ['faucet', 'sink', 'transfer'] as const

type LedgerEntryTag = (typeof LEDGER_ENTRY_TAGS)[number]

interface FaucetRule {
  readonly tag: 'faucet'
  readonly from: readonly SystemAccountKind[]
  readonly to: readonly PlayerAccountKind[]
}

interface SinkRule {
  readonly tag: 'sink'
  readonly from: readonly PlayerAccountKind[]
  readonly to: readonly SystemAccountKind[]
}

interface TransferRule {
  readonly tag: 'transfer'
  readonly from: readonly PlayerAccountKind[]
  readonly to: readonly PlayerAccountKind[]
}

/**
 * The type of `from` and `to` follows from the tag, so a faucet that leaves a player account does
 * not compile.
 */
export type LedgerEntryKindRule = FaucetRule | SinkRule | TransferRule

export type LedgerEntryKindRules<Kind extends string = LedgerEntryKind> = {
  readonly [K in Kind]: LedgerEntryKindRule
}

export const LEDGER_ENTRY_KIND_RULES: LedgerEntryKindRules = {
  starting_grant: { tag: 'faucet', from: ['treasury'], to: ['wallet'] },
  shop_grant: { tag: 'faucet', from: ['treasury'], to: ['wallet'] },
  daily_gift: { tag: 'faucet', from: ['treasury'], to: ['wallet'] },
  hub_sale: { tag: 'faucet', from: ['hub'], to: ['transit'] },
  contract_reward: { tag: 'faucet', from: ['contract'], to: ['transit'] },
  hub_purchase: { tag: 'sink', from: ['transit', 'wallet'], to: ['hub'] },
  commission: { tag: 'sink', from: ['transit'], to: ['hub'] },
  transit_release: { tag: 'transfer', from: ['transit'], to: ['wallet'] },
}

export function ledgerEntryTag(kind: LedgerEntryKind): LedgerEntryTag {
  return LEDGER_ENTRY_KIND_RULES[kind].tag
}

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

/** The change of the sum of all player balances. */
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
