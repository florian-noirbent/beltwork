/**
 * When a chat message was sent, in the browser's time zone and language: the time of day for a
 * message of today, with the day before it for an older one.
 *
 * @param sentAt The instant of the message.
 * @param now The current instant.
 * @returns For example `14:05` or `Dec 21, 14:05`.
 */
export function formatChatTime(sentAt: Date, now: Date): string {
  const isToday = sentAt.toDateString() === now.toDateString()
  return sentAt.toLocaleString(undefined, {
    ...(isToday ? {} : { month: 'short', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  })
}
