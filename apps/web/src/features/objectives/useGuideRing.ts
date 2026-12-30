import { useEffect, useRef } from 'react'
import { useStation } from '../station/useStation'
import { guideTargets, isGoalUnderWay } from './guideTargets'
import { useStationGuide } from './useStationGuide'

const CHECK_MS = 300
const RING_ATTRIBUTE = 'data-guided'

function isShown(element: Element): boolean {
  return element.checkVisibility?.({ visibilityProperty: true }) ?? true
}

/**
 * The deepest target on the page that can be pressed. `null` when the player is already where a
 * target leads, such as on the page of the link.
 */
export function findGuideElement(targets: readonly string[]): Element | null {
  for (const target of targets) {
    const elements = [...document.querySelectorAll(`[data-guide~="${CSS.escape(target)}"]`)]
    if (
      elements.some((element) => element.matches('[aria-current="page"], [aria-pressed="true"]'))
    ) {
      return null
    }
    const element = elements.find(
      (candidate) => !candidate.matches(':disabled') && isShown(candidate),
    )
    if (element !== undefined) {
      return element
    }
  }
  return null
}

/**
 * Puts a soft ring on what the next goal asks the player to press. The targets come and go with the
 * pages and the panels, so it looks for them a few times a second.
 */
export function useGuideRing(): void {
  const { guide } = useStationGuide()
  const { inventory, buildings, activeMiningOperations } = useStation()
  const goal = guide?.next ?? null
  const targets =
    goal === null || isGoalUnderWay(goal, { buildings, activeMiningOperations })
      ? []
      : guideTargets(goal, inventory)
  /** The goal whose last press was made: from there on it only takes time. */
  const pressedGoalIdRef = useRef<string | null>(null)
  const goalId = goal?.id ?? null
  const targetNames = targets.join(' ')

  useEffect(() => {
    if (targetNames === '') {
      return
    }
    const names = targetNames.split(' ')
    let ringed: Element | null = null
    const moveRing = (next: Element | null) => {
      if (next !== ringed) {
        ringed?.removeAttribute(RING_ATTRIBUTE)
        next?.setAttribute(RING_ATTRIBUTE, '')
        ringed = next
      }
    }
    const check = () => {
      if (!document.hidden) {
        moveRing(pressedGoalIdRef.current === goalId ? null : findGuideElement(names))
      }
    }
    const handleClick = (event: MouseEvent) => {
      const pressed = event.target instanceof Element ? event.target.closest('[data-guide]') : null
      // The station tells when it works on the other goals.
      if (names[0] === 'send-trip' && pressed?.matches('[data-guide~="send-trip"]')) {
        pressedGoalIdRef.current = goalId
      }
      check()
    }
    check()
    const timer = setInterval(check, CHECK_MS)
    document.addEventListener('click', handleClick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('click', handleClick)
      moveRing(null)
    }
  }, [goalId, targetNames])
}
