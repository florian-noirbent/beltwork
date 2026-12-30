import { prefersReducedMotion } from './motionPreference'
import type { StagePoint } from './effectsStage'

/** What flying credits and goods land on. Its element carries `data-effect-target`. */
export type EffectTarget = 'credits' | 'storage'

function canAnimate(element: Element): boolean {
  // jsdom and old browsers have no `animate`.
  return typeof element.animate === 'function' && !prefersReducedMotion()
}

export function centerOf(element: Element): StagePoint {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { x: left + width / 2, y: top + height / 2 }
}

export function findEffectTarget(name: EffectTarget): Element | null {
  return document.querySelector(`[data-effect-target="${name}"]`)
}

/** A short shake sideways: the action was refused. */
export function shake(element: Element): void {
  if (canAnimate(element)) {
    element.animate(
      { translate: ['0', '-7px', '6px', '-4px', '2px', '0'] },
      { duration: 360, easing: 'ease-out' },
    )
  }
}

/** Something heavy landed there. */
export function jolt(element: Element, delayMs = 0): void {
  if (canAnimate(element)) {
    element.animate(
      { translate: ['0', '0 4px', '0 -2px', '0 1px', '0'] },
      { delay: delayMs, duration: 280, easing: 'ease-out' },
    )
  }
}

/** Something arrived there. */
export function bump(element: Element): void {
  if (canAnimate(element)) {
    element.animate({ scale: ['1', '1.14', '1'] }, { duration: 320, easing: 'ease-out' })
  }
}

type GhostOptions = {
  zIndex: number
  /** Moves the copy away. The copy is removed at the end. */
  leave: (ghost: HTMLElement) => Animation
}

/**
 * Prepares a copy of an element that is about to leave the page, and returns the function that shows
 * it leaving. React removes an element at once, so the copy plays the exit. It is out of reach of the
 * pointer, the keyboard and assistive technology.
 */
export function prepareGhost(
  source: HTMLElement,
  { zIndex, leave }: GhostOptions,
): (() => void) | null {
  if (!canAnimate(source)) {
    return null
  }
  const { left, top, width, height } = source.getBoundingClientRect()
  const { scrollTop } = source
  const ghost = source.cloneNode(true) as HTMLElement
  for (const element of [ghost, ...ghost.querySelectorAll('*')]) {
    element.removeAttribute('id')
    element.removeAttribute('role')
    // A copied radio button would join the group of the real ones.
    element.removeAttribute('name')
    element.removeAttribute('data-side-panel')
  }
  // A frame would load its page again.
  ghost.querySelectorAll('iframe').forEach((frame) => frame.remove())
  ghost.setAttribute('aria-hidden', 'true')
  ghost.setAttribute('data-ghost', '')
  ghost.inert = true
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${left}px`,
    top: `${top}px`,
    right: 'auto',
    bottom: 'auto',
    width: `${width}px`,
    height: `${height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: String(zIndex),
  })
  return () => {
    document.body.append(ghost)
    ghost.scrollTop = scrollTop
    const remove = () => ghost.remove()
    leave(ghost).finished.then(remove, remove)
  }
}
