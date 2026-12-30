const STORAGE_KEY = 'beltwork.visual-effects'
const REDUCED = 'reduced'

/** What `index.css` reads, so the stylesheet and the scripts agree. */
const ROOT_ATTRIBUTE = 'data-effects'

/** Whether the player turned the effects down on this device, whatever the system asks for. */
export function areEffectsReduced(): boolean {
  return document.documentElement.getAttribute(ROOT_ATTRIBUTE) === REDUCED
}

export function setEffectsReduced(isReduced: boolean): void {
  if (isReduced) {
    document.documentElement.setAttribute(ROOT_ATTRIBUTE, REDUCED)
  } else {
    document.documentElement.removeAttribute(ROOT_ATTRIBUTE)
  }
  try {
    if (isReduced) {
      localStorage.setItem(STORAGE_KEY, REDUCED)
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // A browser that blocks the storage forgets it at the next visit.
  }
}

/** Before the first render, so that nothing moves for a player who turned the effects down. */
export function restoreEffectsPreference(): void {
  try {
    if (localStorage.getItem(STORAGE_KEY) === REDUCED) {
      document.documentElement.setAttribute(ROOT_ATTRIBUTE, REDUCED)
    }
  } catch {
    // Nothing is remembered.
  }
}

/** Read at the moment of each effect: the player and the system can change it at any time. */
export function prefersReducedMotion(): boolean {
  return (
    areEffectsReduced() ||
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  )
}
