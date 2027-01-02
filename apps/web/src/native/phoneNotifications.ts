import { t } from '@lingui/core/macro'
import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import type { PlannedNotification } from './notificationPlan'

const DISABLED_KEY = 'beltwork-notifications-off'

/** Android lists its name in the settings of the app. */
const CHANNEL = { id: 'station', name: t`Station reports` }

/** What the player chose in the game. The phone's own permission is separate. */
function isTurnedOff(): boolean {
  return localStorage.getItem(DISABLED_KEY) !== null
}

export async function areNotificationsOn(): Promise<boolean> {
  return !isTurnedOff() && (await LocalNotifications.checkPermissions()).display === 'granted'
}

/** Whether they are on now: the phone may refuse, and then only its settings can allow them. */
export async function turnNotificationsOn(): Promise<boolean> {
  localStorage.removeItem(DISABLED_KEY)
  return (await LocalNotifications.requestPermissions()).display === 'granted'
}

export async function turnNotificationsOff(): Promise<void> {
  localStorage.setItem(DISABLED_KEY, 'true')
  await replaceNotifications([])
}

/** Shows the phone's question, unless the player has answered it or turned the messages off. */
export async function askForNotificationsOnce(): Promise<void> {
  if (!isTurnedOff() && (await LocalNotifications.checkPermissions()).display === 'prompt') {
    await LocalNotifications.requestPermissions()
  }
}

let lastChange: Promise<void> = Promise.resolve()

/** Replaces every message left with the phone. The calls take effect in their order. */
export function replaceNotifications(planned: readonly PlannedNotification[]): Promise<void> {
  lastChange = lastChange
    .then(() => replaceNow(planned))
    .catch((error: unknown) => console.error('the notifications could not be changed', error))
  return lastChange
}

async function replaceNow(planned: readonly PlannedNotification[]): Promise<void> {
  const { notifications: pending } = await LocalNotifications.getPending()
  const kept = planned.length > 0 && (await areNotificationsOn()) ? planned : []
  // The new ones first, which replace those of the same id: the phone may stop the page in between.
  if (kept.length > 0) {
    await schedule(kept)
  }
  const outdated = pending.filter(({ id }) => !kept.some((notification) => notification.id === id))
  if (outdated.length > 0) {
    await LocalNotifications.cancel({ notifications: outdated.map(({ id }) => ({ id })) })
  }
}

async function schedule(planned: readonly PlannedNotification[]): Promise<void> {
  if (Capacitor.getPlatform() === 'android') {
    await LocalNotifications.createChannel(CHANNEL)
  }
  await LocalNotifications.schedule({
    notifications: planned.map(({ id, atMs, title, body }) => ({
      id,
      title,
      body,
      // Android cuts `body` to one line.
      largeBody: body,
      channelId: CHANNEL.id,
      // No file has this name, so iOS plays its own sound. Without a name it plays none.
      sound: 'default',
      schedule: { at: new Date(atMs), allowWhileIdle: true },
      // On Android an exact alarm needs a permission that the player must find in the settings.
      isExactNotification: false,
    })),
  })
}

/** The player is back in the game, which shows all of it. */
export function clearNotifications(): Promise<void> {
  void LocalNotifications.removeAllDeliveredNotifications().catch(() => undefined)
  return replaceNotifications([])
}
