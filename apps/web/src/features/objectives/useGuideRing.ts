import { useEffect } from 'react'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import { useCatalog } from '../catalog/useCatalog'
import { useStationTrips } from '../market/useStationTrips'
import { useStation } from '../station/useStation'
import { guideTargets, isGoalUnderWay } from './guideTargets'
import { useNextGoal } from './useStationGuide'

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
  const controls = [...document.querySelectorAll('[data-guide]')]
  for (const target of targets) {
    const elements = controls.filter((control) =>
      control.getAttribute('data-guide')?.split(' ').includes(target),
    )
    if (
      elements.some((element) => element.matches('[aria-current="page"], [aria-pressed="true"]'))
    ) {
      return null
    }
    const element = elements.find((control) => !control.matches(':disabled') && isShown(control))
    if (element !== undefined) {
      return element
    }
  }
  return null
}

/**
 * Puts a soft ring on what the next goal asks the player to press. The targets come and go with the
 * pages and the panels, so it looks for them a few times a second while the page is visible.
 */
export function useGuideRing(): void {
  const goal = useNextGoal()
  const { inventory, buildings, activeMiningOperations } = useStation()
  const { blueprints } = useCatalog()
  const isPageVisible = useIsPageVisible()
  const trips = useStationTrips(goal?.goal_kind === 'hub_sale') ?? []

  let targets: readonly string[] = []
  if (goal !== null && !isGoalUnderWay(goal, { buildings, activeMiningOperations, trips })) {
    const blueprint = goal.blueprint_id === null ? undefined : blueprints.get(goal.blueprint_id)
    targets = guideTargets(goal, { inventory, factoryType: blueprint?.buildingId ?? null })
  }
  const targetNames = targets.join(' ')

  useEffect(() => {
    if (targetNames === '' || !isPageVisible) {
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
    const check = () => moveRing(findGuideElement(names))
    check()
    const timer = setInterval(check, CHECK_MS)
    return () => {
      clearInterval(timer)
      moveRing(null)
    }
  }, [isPageVisible, targetNames])
}
