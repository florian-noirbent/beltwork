import { dateLocale } from '../../i18n/format'

/** The time of day for a message of today, with the day before it for an older one. */
export function formatChatTime(sentAt: Date, now: Date): string {
  const isToday = sentAt.toDateString() === now.toDateString()
  return sentAt.toLocaleString(dateLocale(), {
    ...(isToday ? {} : { month: 'short', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** The day and the time, such as the end of a suspension. */
export function formatChatDate(at: Date): string {
  return at.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })
}
