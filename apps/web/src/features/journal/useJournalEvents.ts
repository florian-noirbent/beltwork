import { t } from '@lingui/core/macro'
import { useEffect, useRef, useState } from 'react'
import type { JournalEventRow, JournalFilters } from '../../types/app'
import { fetchJournalEvents } from './api'
import { defaultJournalFilters } from './journalFilters'

export type JournalEventsStatus = 'loading' | 'ready' | 'empty' | 'error'

/** The journal's entries, newest first, page by page, with the filters they are read with. */
export function useJournalEvents() {
  const [filters, setFilters] = useState<JournalFilters>(defaultJournalFilters)
  const [events, setEvents] = useState<JournalEventRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [status, setStatus] = useState<JournalEventsStatus>('loading')
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  /** Counts the first-page loads, so an answer that belongs to an older one is dropped. */
  const requestVersionRef = useRef(0)

  // Called by the handlers, not by the effect, which must not set state synchronously.
  function showFirstPageLoading() {
    setStatus('loading')
    setIsLoadingMore(false)
    setLoadMoreError(null)
    setNextCursor(null)
  }

  function loadFirstPage(nextFilters: JournalFilters): Promise<void> {
    const requestVersion = ++requestVersionRef.current

    return fetchJournalEvents(nextFilters).then(
      (journalPage) => {
        if (requestVersion !== requestVersionRef.current) {
          return
        }

        setEvents(journalPage.events)
        setNextCursor(journalPage.nextCursor)
        setStatus(journalPage.events.length > 0 ? 'ready' : 'empty')
      },
      () => {
        if (requestVersion !== requestVersionRef.current) {
          return
        }

        setEvents([])
        setStatus('error')
      },
    )
  }

  useEffect(() => {
    void loadFirstPage(filters)
  }, [filters])

  function changeFilters(nextFilters: JournalFilters) {
    showFirstPageLoading()
    setFilters(nextFilters)
  }

  function reload() {
    showFirstPageLoading()
    void loadFirstPage(filters)
  }

  async function loadMore(): Promise<void> {
    if (!nextCursor || isLoadingMore) {
      return
    }

    const requestVersion = requestVersionRef.current
    setIsLoadingMore(true)
    setLoadMoreError(null)

    try {
      const journalPage = await fetchJournalEvents(filters, nextCursor)
      if (requestVersion !== requestVersionRef.current) {
        return
      }

      setEvents((currentEvents) => {
        const heldIds = new Set(currentEvents.map((event) => event.id))
        return [...currentEvents, ...journalPage.events.filter((event) => !heldIds.has(event.id))]
      })
      setNextCursor(journalPage.nextCursor)
    } catch {
      if (requestVersion !== requestVersionRef.current) {
        return
      }

      setLoadMoreError(t`The archive could not recover older transmissions. Try again.`)
    } finally {
      if (requestVersion === requestVersionRef.current) {
        setIsLoadingMore(false)
      }
    }
  }

  return {
    filters,
    changeFilters,
    events,
    status,
    reload,
    hasMore: nextCursor !== null,
    isLoadingMore,
    loadMoreError,
    loadMore,
  }
}
