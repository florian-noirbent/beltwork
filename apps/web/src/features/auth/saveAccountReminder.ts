/** Whether this browser has asked a guest to save their account. */

function storageKey(playerId: string): string {
  return `beltwork.save-account-reminder.${playerId}`
}

export function wasSaveAccountReminderClosed(playerId: string): boolean {
  try {
    return localStorage.getItem(storageKey(playerId)) !== null
  } catch {
    return false
  }
}

/** A browser that blocks the storage asks again at the next visit. */
export function rememberSaveAccountReminder(playerId: string): void {
  try {
    localStorage.setItem(storageKey(playerId), 'closed')
  } catch {
    // Nothing to do.
  }
}
