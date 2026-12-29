/**
 * Whether somebody uses the page. A tab left open keeps sending requests, on timers and on live
 * updates; the API must not take them for the player (`PLAYER_IDLE_HEADER`).
 */

/** How long the player counts as there after the last sign of them. */
export const PLAYER_PRESENT_MS = 5 * 60_000

/** A screen reader or voice control may send a `click` alone. */
const PLAYER_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'click'] as const

/** Opening the page, or coming back to its tab, is a sign of the player like any input. */
let lastSignAtMs = isPageVisible() ? Date.now() : Number.NEGATIVE_INFINITY
const returnListeners = new Set<() => void>()

function isPageVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

export function isPlayerPresent(): boolean {
  return isPageVisible() && Date.now() - lastSignAtMs <= PLAYER_PRESENT_MS
}

/**
 * Calls the listener when the tab becomes visible, and at the first input after the player was not
 * there. The player already counts as present then. Returns the unsubscribe.
 */
export function onPlayerReturn(listener: () => void): () => void {
  returnListeners.add(listener)
  return () => {
    returnListeners.delete(listener)
  }
}

function recordSign({ isReturn }: { isReturn: boolean }): void {
  lastSignAtMs = Date.now()
  if (isReturn) {
    returnListeners.forEach((listener) => listener())
  }
}

// Capturing, on the outermost targets, so these run before every other handler: the requests of
// those handlers already count as the player's.
for (const type of PLAYER_EVENTS) {
  window.addEventListener(type, () => recordSign({ isReturn: !isPlayerPresent() }), {
    passive: true,
    capture: true,
  })
}
window.addEventListener(
  'visibilitychange',
  () => {
    if (isPageVisible()) {
      recordSign({ isReturn: true })
    }
  },
  { capture: true },
)
