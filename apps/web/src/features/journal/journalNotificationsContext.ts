import { createContext } from 'react'
import type { JournalBannerNotification } from '../../types/app'

type JournalNotificationsContextValue = {
  notifications: JournalBannerNotification[]
  dismissNotification: (notificationId: string) => void
}

export const JournalNotificationsContext = createContext<JournalNotificationsContextValue | null>(
  null,
)
