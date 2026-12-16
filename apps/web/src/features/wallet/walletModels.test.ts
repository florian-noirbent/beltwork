import { LEDGER_ENTRY_KIND_VALUES, WALLET_ACCOUNTS } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ledgerEntryKindLabel, walletAccountLabel } from './walletModels'

describe('wallet labels', () => {
  it('labels every kind of ledger entry, each differently', () => {
    const labels = LEDGER_ENTRY_KIND_VALUES.map(ledgerEntryKindLabel)

    expect(labels.every((label) => label.length > 0)).toBe(true)
    expect(new Set(labels).size).toBe(labels.length)
    expect(ledgerEntryKindLabel('transit_release')).toBe('Freighter arrived: credits released')
  })

  it('labels both accounts of the player', () => {
    expect(WALLET_ACCOUNTS.map(walletAccountLabel)).toEqual(['Wallet', 'In transit'])
  })
})
