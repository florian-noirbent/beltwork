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

/** A gauge answers at most this often, since many gains can land one after the other. */
const LANDING_GAP_MS = 350
const lastLandingAtMs = new Map<EffectTarget, number>()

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
      const nowMs = performance.now()
      if (nowMs - (lastLandingAtMs.get(target) ?? -LANDING_GAP_MS) < LANDING_GAP_MS) {
        return
      }
      lastLandingAtMs.set(target, nowMs)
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

type ExpectedGain = { goods: Map<string, number>; untilMs: number }

const CREDITS = 'credits'
let expectedGains: ExpectedGain[] = []

/**
 * Announces a gain that a component shows in its own way (`flyContents`), so that `HudFeedback` leaves
 * it out when the wallet or the storage tells of it, whichever comes first.
 */
export function expectGains({ credits, resources }: Contents, forMs: number): void {
  const goods = new Map(resources.map(({ resource_key, amount }) => [resource_key, amount]))
  goods.set(CREDITS, credits)
  expectedGains = [...expectedGains, { goods, untilMs: performance.now() + forMs }]
}

/** What is left of a gain without the expected part, which is then used up. */
export function takeExpectedGain(good: 'credits' | (string & {}), amount: number): number {
  expectedGains = expectedGains.filter(({ untilMs }) => performance.now() < untilMs)
  let rest = amount
  for (const { goods } of expectedGains) {
    const taken = Math.min(rest, goods.get(good) ?? 0)
    goods.set(good, (goods.get(good) ?? 0) - taken)
    rest -= taken
  }
  return rest
}
