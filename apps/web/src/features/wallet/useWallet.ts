import { useContext } from 'react'
import { WalletContext } from './walletContext'

export function useWallet() {
  const context = useContext(WalletContext)
  if (context === null) {
    throw new Error('useWallet must be used within WalletProvider')
  }

  return context
}
