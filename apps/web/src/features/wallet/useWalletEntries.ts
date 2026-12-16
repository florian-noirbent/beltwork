import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchWalletEntries } from './api'
import type { WalletEntryRow } from './walletModels'

/** What the ledger list holds. */
export type WalletEntries = {
  /**
   * `loading` until the first page answers, `ready` once it has, `no_wallet` for a player created
   * before the ledger, and `error` when the first page failed.
   */
  status: 'loading' | 'ready' | 'no_wallet' | 'error'
  /** The entries of the pages loaded, newest first. */
  entries: WalletEntryRow[]
  /** Whether a later page exists. */
  hasMore: boolean
  /** Whether a later page is loading. */
  isLoadingMore: boolean
  /** Whether the last request for a later page failed. */
  loadMoreFailed: boolean
  /**
   * Loads the next page and appends it. It does nothing without one, while one is loading, or
   * while the first page is loading again: a page that follows the old first page would leave a
   * gap under the new one.
   */
  loadMore: () => void
  /** Loads the first page again, for example after it failed. */
  reload: () => void
}

/**
 * The player's ledger entries, newest first, page by page (`GET /v1/wallet/entries`). It loads the
 * first page at once, again each time `reloadKey` changes and on `reload()`, which drops the later
 * pages loaded: the caller passes a key that changes with the balances, so new entries show at the
 * top.
 *
 * @param reloadKey A value whose change loads the first page again.
 * @returns The entries.
 */
export function useWalletEntries(reloadKey: string): WalletEntries {
  const [status, setStatus] = useState<WalletEntries['status']>('loading')
  const [entries, setEntries] = useState<WalletEntryRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadMoreFailed, setLoadMoreFailed] = useState(false)
  /** Counts the first-page loads, so a page answered for an older one is dropped. */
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
