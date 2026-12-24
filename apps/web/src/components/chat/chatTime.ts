/** The time of day for a message of today, with the day before it for an older one. */
export function formatChatTime(sentAt: Date, now: Date): string {
  const isToday = sentAt.toDateString() === now.toDateString()
  return sentAt.toLocaleString(undefined, {
    ...(isToday ? {} : { month: 'short', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  })
}
