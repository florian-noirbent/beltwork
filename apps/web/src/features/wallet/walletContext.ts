import { createContext } from 'react'
import type { Wallet } from './walletModels'

export type WalletContextValue = {
  /** `error` when no answer was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** `null` before the first answer, or for a player with no wallet. */
  wallet: Wallet | null
  refresh: () => void
}

export const WalletContext = createContext<WalletContextValue | null>(null)
