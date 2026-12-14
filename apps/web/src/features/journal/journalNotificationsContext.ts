import { createContext } from 'react'
import type { JournalBannerNotification } from '../../types/app'

/**
 * Completion banners shared by `JournalNotificationsProvider` and read with
 * `useJournalNotifications`.
 */
export type JournalNotificationsContextValue = {
  notifications: JournalBannerNotification[]
  dismissNotification: (notificationId: string) => void
}

export const JournalNotificationsContext = createContext<JournalNotificationsContextValue | null>(
  null,
)
