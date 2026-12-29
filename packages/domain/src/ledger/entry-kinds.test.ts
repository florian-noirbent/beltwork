import { describe, expect, it } from 'vitest'
import { ACCOUNT_KINDS, isSystemAccountKind } from './accounts.js'
import {
  isAllowedMovement,
  LEDGER_ENTRY_KIND_RULES,
  LEDGER_ENTRY_KINDS,
  LEDGER_ENTRY_TAGS,
  ledgerEntryTag,
  moneySupplyChange,
  type LedgerEntryKind,
  type LedgerEntryKindRule,
  type LedgerEntryKindRules,
} from './entry-kinds.js'

describe('ledger entry kinds', () => {
  it('gives every entry kind exactly one tag, and no rule to a kind that does not exist', () => {
    expect(Object.keys(LEDGER_ENTRY_KIND_RULES).sort()).toEqual([...LEDGER_ENTRY_KINDS].sort())
    for (const kind of LEDGER_ENTRY_KINDS) {
      expect(LEDGER_ENTRY_TAGS).toContain(ledgerEntryTag(kind))
    }
  })

  it('tags each kind as the table of ADR-0008, section 4', () => {
    expect(
      Object.fromEntries(LEDGER_ENTRY_KINDS.map((kind) => [kind, ledgerEntryTag(kind)])),
    ).toEqual({
      starting_grant: 'faucet',
      shop_grant: 'faucet',
      daily_gift: 'faucet',
      hub_sale: 'faucet',
      contract_reward: 'faucet',
      hub_purchase: 'sink',
      commission: 'sink',
      transit_release: 'transfer',
    })
  })

  it('does not compile a kind without a tag, nor a rule whose direction contradicts its tag', () => {
    // A kind added to the list without a rule: the real rules lack it.
    // @ts-expect-error: the rule of `loan` is missing.
    const missing: LedgerEntryKindRules<LedgerEntryKind | 'loan'> = LEDGER_ENTRY_KIND_RULES
    // @ts-expect-error: a faucet leaves a system account, never a wallet.
    const backwardsFaucet: LedgerEntryKindRule = { tag: 'faucet', from: ['wallet'], to: ['wallet'] }
    // @ts-expect-error: a transfer stays between player accounts.
    const leakingTransfer: LedgerEntryKindRule = { tag: 'transfer', from: ['transit'], to: ['hub'] }
    // @ts-expect-error: a kind has one tag, not two.
    const twoTags: LedgerEntryKindRule = { tag: ['faucet', 'sink'], from: ['hub'], to: ['wallet'] }
    expect([missing, backwardsFaucet, leakingTransfer, twoTags]).toHaveLength(4)
  })

  it('moves faucets from system to player accounts, sinks back, and transfers between player accounts', () => {
    for (const kind of LEDGER_ENTRY_KINDS) {
      for (const from of ACCOUNT_KINDS) {
        for (const to of ACCOUNT_KINDS) {
          if (!isAllowedMovement(kind, from, to)) {
            continue
          }
          const tag = ledgerEntryTag(kind)
          expect([isSystemAccountKind(from), isSystemAccountKind(to)]).toEqual(
            tag === 'faucet' ? [true, false] : tag === 'sink' ? [false, true] : [false, false],
          )
        }
      }
    }
  })

  it('allows the movements of the table of ADR-0008, section 4, and no other', () => {
    const allowed = LEDGER_ENTRY_KINDS.flatMap((kind) =>
      ACCOUNT_KINDS.flatMap((from) =>
        ACCOUNT_KINDS.filter((to) => isAllowedMovement(kind, from, to)).map(
          (to) => `${kind}: ${from} -> ${to}`,
        ),
      ),
    )
    expect(allowed).toEqual([
      'starting_grant: treasury -> wallet',
      'shop_grant: treasury -> wallet',
      'daily_gift: treasury -> wallet',
      'hub_sale: hub -> transit',
      'contract_reward: contract -> transit',
      'hub_purchase: wallet -> hub',
      'hub_purchase: transit -> hub',
      'commission: transit -> hub',
      'transit_release: transit -> wallet',
    ])
  })

  it('changes the money supply by a faucet, minus a sink, and not by a transfer', () => {
    expect(moneySupplyChange('hub_sale', 40)).toBe(40)
    expect(moneySupplyChange('commission', 40)).toBe(-40)
    expect(moneySupplyChange('transit_release', 40)).toBe(0)
  })
})
