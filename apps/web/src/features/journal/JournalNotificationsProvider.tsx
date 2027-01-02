import { t } from '@lingui/core/macro'
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react'
import { fetchJournalEvents } from './api'
import type { JournalEventType } from '@beltwork/contracts'
import { showRewardCard } from '../effects/rewardCards'
import { announceMoment } from '../effects/gameMoments'
import { defaultJournalFilters } from './journalFilters'
import { JournalNotificationsContext } from './journalNotificationsContext'
import { useLiveUpdateEvent } from '../liveUpdates/useLiveUpdates'
import { useStation } from '../station/useStation'
import type { JournalBannerNotification, JournalEventRow } from '../../types/app'

/** It shows as a reward and not as a banner. */
const CONTRACT_REWARD_EVENT: JournalEventType = 'station.contract.reward.received.v1'

/** An older reward is no news: the away summary tells of it, so it shows as a banner only. */
const REWARD_NEWS_MS = 60_000

/** The snapshot of the station does not know yet when the crate arrives. */
const HELP_ANSWERED_EVENT: JournalEventType = 'station.help.answered.v1'

const COMPLETION_BANNER_VISIBLE_MS = 8_000

type JournalNotificationsProviderProps = {
  children: ReactNode
}

type JournalAnchor = {
  id: string
}

/**
 * Shows a banner for 8 seconds for every journal entry written after the shell opened. It loads the
 * new entries when the station refreshes and on each `journal` event of the live update stream
 * (ADR-0014).
 */
export function JournalNotificationsProvider({ children }: JournalNotificationsProviderProps) {
  const { snapshotRefreshRevision, refreshStationSnapshot } = useStation()
  /** Counts the `journal` events of the live update stream. */
  const [journalEventRevision, setJournalEventRevision] = useState(0)
  useLiveUpdateEvent('journal', () => setJournalEventRevision((revision) => revision + 1))
  const [notifications, setNotifications] = useState<JournalBannerNotification[]>([])
  const latestAnchorRef = useRef<JournalAnchor | null>(null)
  const shownNotificationIdsRef = useRef<Set<string>>(new Set())
  const dismissTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const [isSeeded, setIsSeeded] = useState(false)
  const requestVersionRef = useRef(0)

  function dismissNotification(notificationId: string) {
    const timer = dismissTimersRef.current.get(notificationId)
    if (timer) {
      clearTimeout(timer)
      dismissTimersRef.current.delete(notificationId)
    }

    setNotifications((currentNotifications) =>
      currentNotifications.filter((notification) => notification.id !== notificationId),
    )
  }

  // Effect Event: called by the effect without being one of its dependencies.
  const queueNotifications = useEffectEvent((events: JournalEventRow[]) => {
    if (events.length === 0) {
      return
    }

    const pendingNotifications: JournalBannerNotification[] = []
    const rewards: JournalEventRow[] = []
    const nowMs = Date.now()

    for (const event of events) {
      if (shownNotificationIdsRef.current.has(event.id)) {
        continue
      }

      shownNotificationIdsRef.current.add(event.id)
      if (
        event.eventType === CONTRACT_REWARD_EVENT &&
        nowMs - Date.parse(event.occurredAt) < REWARD_NEWS_MS
      ) {
        rewards.push(event)
        continue
      }
      pendingNotifications.push({
        ...event,
        expiresAt: nowMs + COMPLETION_BANNER_VISIBLE_MS,
      })
    }

    if (pendingNotifications.some(({ eventType }) => eventType === HELP_ANSWERED_EVENT)) {
      refreshStationSnapshot().catch(() => {})
    }
    if (rewards.length > 0) {
      showRewardCard({
        title: t`Contract paid`,
        text: rewards[0].description,
        detail: rewards.length > 1 ? t`And ${rewards.length - 1} more in the journal.` : null,
        progress: null,
        moment: 'contract.paid',
      })
    }
    if (pendingNotifications.length === 0) {
      return
    }

    setNotifications((currentNotifications) => [...pendingNotifications, ...currentNotifications])
    announceMoment(
      pendingNotifications.some(({ importance }) => importance === 'warning')
        ? 'warning.shown'
        : 'banner.shown',
    )

    for (const notification of pendingNotifications) {
      const timer = setTimeout(
        () => {
          dismissNotification(notification.id)
        },
        Math.max(0, notification.expiresAt - Date.now()),
      )

      dismissTimersRef.current.set(notification.id, timer)
    }
  })

  useEffect(() => {
    let isMounted = true
    const requestVersion = ++requestVersionRef.current

    async function seedLatestAnchor() {
      try {
        const firstPage = await fetchJournalEvents(defaultJournalFilters)
        if (!isMounted || requestVersion !== requestVersionRef.current) {
          return
        }

        latestAnchorRef.current = firstPage.events[0] ? { id: firstPage.events[0].id } : null
      } catch {
        if (!isMounted || requestVersion !== requestVersionRef.current) {
          return
        }

        latestAnchorRef.current = null
      } finally {
        if (isMounted && requestVersion === requestVersionRef.current) {
          setIsSeeded(true)
        }
      }
    }

    void seedLatestAnchor()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    if (!isSeeded || (snapshotRefreshRevision === 0 && journalEventRevision === 0)) {
      return
    }

    let isMounted = true
    const requestVersion = ++requestVersionRef.current

    async function loadCompletionsSinceAnchor() {
      try {
        const previousAnchor = latestAnchorRef.current
        let cursor: string | null = null
        let newestEventId: string | null = null
        const candidateEvents: JournalEventRow[] = []

        while (true) {
          const page = await fetchJournalEvents(defaultJournalFilters, cursor)
          if (!isMounted || requestVersion !== requestVersionRef.current) {
            return
          }

          if (!newestEventId && page.events[0]) {
            newestEventId = page.events[0].id
          }

          if (previousAnchor) {
            const anchorIndex = page.events.findIndex((event) => event.id === previousAnchor.id)
            if (anchorIndex >= 0) {
              candidateEvents.push(...page.events.slice(0, anchorIndex))
              break
            }
          }

          candidateEvents.push(...page.events)

          if (!page.nextCursor) {
            break
          }

          cursor = page.nextCursor
        }

        if (!isMounted || requestVersion !== requestVersionRef.current) {
          return
        }

        if (newestEventId) {
          latestAnchorRef.current = { id: newestEventId }
        }

        queueNotifications(candidateEvents)
      } catch {
        return
      }
    }

    void loadCompletionsSinceAnchor()

    return () => {
      isMounted = false
    }
  }, [isSeeded, snapshotRefreshRevision, journalEventRevision])

  useEffect(() => {
    const dismissTimers = dismissTimersRef.current
    return () => {
      for (const timer of dismissTimers.values()) {
        clearTimeout(timer)
      }
      dismissTimers.clear()
    }
  }, [])

  return (
    <JournalNotificationsContext.Provider value={{ notifications, dismissNotification }}>
      {children}
    </JournalNotificationsContext.Provider>
  )
}
