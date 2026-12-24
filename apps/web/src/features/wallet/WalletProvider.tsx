import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchWallet } from './api'
import { WalletContext, type WalletContextValue } from './walletContext'
import type { Wallet } from './walletModels'

type WalletProviderProps = {
  children: ReactNode
}

/**
 * Holds the player's balances for the shell. It loads them again after every refresh of the station
 * snapshots. The arrival of a trade trip is a term of `next_change_at`, so the balance shows the
 * released credits at the arrival. A failed load keeps the last balances.
 */
export function WalletProvider({ children }: WalletProviderProps) {
  const { snapshotRefreshRevision } = useStation()
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [status, setStatus] = useState<WalletContextValue['status']>('loading')
  const [refreshRevision, setRefreshRevision] = useState(0)
  /** Counts the loads, so that an answer older than the last one started is dropped. */
  const loadSequenceRef = useRef(0)

  useEffect(() => {
    const sequence = ++loadSequenceRef.current
    fetchWallet().then(
      (next) => {
        if (sequence !== loadSequenceRef.current) {
          return
        }
        setWallet(next)
        setStatus('ready')
      },
      () => {
        if (sequence !== loadSequenceRef.current) {
          return
        }
        setStatus((current) => (current === 'ready' ? 'ready' : 'error'))
      },
    )
    return () => {
      // Drop the answer of a load still in flight.
      loadSequenceRef.current += 1
    }
  }, [snapshotRefreshRevision, refreshRevision])

  const refresh = useCallback(() => {
    setRefreshRevision((revision) => revision + 1)
  }, [])

  const value = useMemo<WalletContextValue>(
    () => ({ status, wallet, refresh }),
    [status, wallet, refresh],
  )

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}
