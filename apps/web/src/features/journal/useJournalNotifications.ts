import { useContext } from 'react'
import { JournalNotificationsContext } from './journalNotificationsContext'

export function useJournalNotifications() {
  const context = useContext(JournalNotificationsContext)
  if (context === null) {
    throw new Error('useJournalNotifications must be used within JournalNotificationsProvider')
  }

  return context
}
