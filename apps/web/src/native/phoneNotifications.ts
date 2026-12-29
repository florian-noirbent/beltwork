import { LocalNotifications } from '@capacitor/local-notifications'
import type { PlannedNotification } from './stationNotifications'

const DISABLED_KEY = 'beltwork-notifications-off'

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
  const { notifications } = await LocalNotifications.getPending()
  if (notifications.length > 0) {
    await LocalNotifications.cancel({ notifications: notifications.map(({ id }) => ({ id })) })
  }
  if (planned.length === 0 || !(await areNotificationsOn())) {
    return
  }
  await LocalNotifications.schedule({
    notifications: planned.map(({ id, atMs, title, body }) => ({
      id,
      title,
      body,
      schedule: { at: new Date(atMs), allowWhileIdle: true },
      // An exact alarm needs a permission that Google Play keeps for alarm clocks and calendars.
      isExactNotification: false,
    })),
  })
}

/** The player is back in the game, which shows all of it. */
export function clearNotifications(): Promise<void> {
  void LocalNotifications.removeAllDeliveredNotifications().catch(() => undefined)
  return replaceNotifications([])
}
