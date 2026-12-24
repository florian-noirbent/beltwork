import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchWalletEntries } from './api'
import type { WalletEntryRow } from './walletModels'

type WalletEntries = {
  /** `no_wallet` for a player created before the ledger, `error` when the first page failed. */
  status: 'loading' | 'ready' | 'no_wallet' | 'error'
  entries: WalletEntryRow[]
  hasMore: boolean
  isLoadingMore: boolean
  loadMoreFailed: boolean
  /**
   * Does nothing without a next page, while one is loading, or while the first page is loading
   * again: a page that follows the old first page would leave a gap under the new one.
   */
  loadMore: () => void
  reload: () => void
}

/**
 * A new `reloadKey` loads the first page again and drops the later pages: the caller passes a key
 * that changes with the balances, so new entries show at the top.
 */
export function useWalletEntries(reloadKey: string): WalletEntries {
  const [status, setStatus] = useState<WalletEntries['status']>('loading')
  const [entries, setEntries] = useState<WalletEntryRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadMoreFailed, setLoadMoreFailed] = useState(false)
  const generationRef = useRef(0)
  /** Whether a first page is in flight: `loadMore` waits for it. */
  const firstPagePendingRef = useRef(false)
  const [reloadRevision, setReloadRevision] = useState(0)

  useEffect(() => {
    const generation = ++generationRef.current
    firstPagePendingRef.current = true
    fetchWalletEntries().then(
      (page) => {
        if (generation !== generationRef.current) {
          return
        }
        firstPagePendingRef.current = false
        setIsLoadingMore(false)
        setLoadMoreFailed(false)
        if (page === null) {
          setEntries([])
          setNextCursor(null)
          setStatus('no_wallet')
          return
        }
        setEntries(page.entries)
        setNextCursor(page.nextCursor)
        setStatus('ready')
      },
      () => {
        if (generation !== generationRef.current) {
          return
        }
        firstPagePendingRef.current = false
        setIsLoadingMore(false)
        setStatus((current) => (current === 'ready' ? 'ready' : 'error'))
      },
    )
    return () => {
      generationRef.current += 1
    }
  }, [reloadKey, reloadRevision])

  const loadMore = useCallback(() => {
    if (nextCursor === null || isLoadingMore || firstPagePendingRef.current) {
      return
    }
    const generation = generationRef.current
    setIsLoadingMore(true)
    setLoadMoreFailed(false)
    fetchWalletEntries(nextCursor).then(
      (page) => {
        if (generation !== generationRef.current) {
          return
        }
        setIsLoadingMore(false)
        if (page === null) {
          return
        }
        setEntries((current) => [...current, ...page.entries])
        setNextCursor(page.nextCursor)
      },
      () => {
        if (generation !== generationRef.current) {
          return
        }
        setIsLoadingMore(false)
        setLoadMoreFailed(true)
      },
    )
  }, [isLoadingMore, nextCursor])

  const reload = useCallback(() => {
    setReloadRevision((revision) => revision + 1)
  }, [])

  return {
    status,
    entries,
    hasMore: nextCursor !== null,
    isLoadingMore,
    loadMoreFailed,
    loadMore,
    reload,
  }
}
