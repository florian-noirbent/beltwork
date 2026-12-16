import { createContext } from 'react'
import type { Wallet } from './walletModels'

/**
 * The player's balances, shared by `WalletProvider` and read with `useWallet`.
 */
export type WalletContextValue = {
  /** `loading` until the first answer, then `ready`, or `error` when no answer was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** The last balances loaded, or `null` before the first answer or for a player with no wallet. */
  wallet: Wallet | null
  /** Loads the balances now, for example after a trip commit. */
  refresh: () => void
}

export const WalletContext = createContext<WalletContextValue | null>(null)
