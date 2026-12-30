import { useEffect } from 'react'
import { bump, centerOf, findEffectTarget, type EffectTarget } from './elementEffects'
import { effectColors, playFlight, playSparks, type StagePoint } from './effectsStage'
import { announceMoment } from './gameMoments'

type GainFlight = {
  from: StagePoint
  /** The address of an image, or `null` for credits. */
  imagePath: string | null
  count: number
  delayMs?: number
}

export function gainColor(target: EffectTarget): string {
  return target === 'credits' ? effectColors.brass : effectColors.signal
}

/** Lets a gain fly to its gauge in the top bar, which answers when it lands. */
export function flyToGauge(target: EffectTarget, { from, ...flight }: GainFlight): void {
  const gauge = findEffectTarget(target)
  if (gauge === null) {
    return
  }
  const to = centerOf(gauge)
  playFlight({
    ...flight,
    from,
    to,
    onArrive: () => {
      bump(gauge)
      playSparks(to, { color: gainColor(target), count: 10, reach: 34 })
    },
  })
}

export type Contents = {
  credits: number
  resources: readonly { resource_key: string; amount: number }[]
}

/** Lets each line of a shown list of contents (`DealContents`) fly to the top bar. */
export function flyContents(
  list: Element,
  { credits, resources }: Contents,
  iconPath: (resourceKey: string) => string,
): void {
  const goods = resources.map(({ resource_key }) => iconPath(resource_key))
  const imagePaths = credits > 0 ? [null, ...goods] : goods
  imagePaths.forEach((imagePath, index) => {
    const line = list.children[index]
    if (line !== undefined) {
      // From the icon at the start of the line.
      const icon = line.firstElementChild ?? line
      flyToGauge(imagePath === null ? 'credits' : 'storage', {
        from: centerOf(icon),
        imagePath,
        count: imagePath === null ? 5 : 2,
        delayMs: index * 90,
      })
    }
  })
  if (credits > 0) {
    announceMoment('credits.gained')
  }
  if (goods.length > 0) {
    announceMoment('goods.gained')
  }
}

let holdCount = 0

/** While the page shows a gain in its own way, `HudFeedback` leaves it alone. */
export function areGainsHeld(): boolean {
  return holdCount > 0
}

export function useHoldGains(isHeld: boolean): void {
  useEffect(() => {
    if (!isHeld) {
      return
    }
    holdCount += 1
    return () => {
      holdCount -= 1
    }
  }, [isHeld])
}
