import { useEffect, useRef } from 'react'
import { recentActionPoint } from '../../features/effects/actionFeedback'
import {
  centerOf,
  findEffectTarget,
  type EffectTarget,
} from '../../features/effects/elementEffects'
import { playFloatingText } from '../../features/effects/effectsStage'
import { flyToGauge, gainColor, takeExpectedGain } from '../../features/effects/gainFlight'
import { announceMoment } from '../../features/effects/gameMoments'
import { goodsGained } from '../../features/effects/goodsGained'
import { useCatalog } from '../../features/catalog/useCatalog'
import { useStation } from '../../features/station/useStation'
import { useWallet } from '../../features/wallet/useWallet'
import type { InventoryRow } from '../../types/app'

/** How far below its gauge a gain appears when no action of the player caused it. */
const DEFAULT_DROP_PX = 170

/** Over the tick that plays on the pressed control. */
const TEXT_LIFT_PX = 32

const amountFormat = new Intl.NumberFormat('en-US')

function flyTo(
  target: EffectTarget,
  gain: { amount: number; imagePath: string | null; count: number; index: number },
) {
  const element = findEffectTarget(target)
  if (element === null) {
    return
  }
  const to = centerOf(element)
  const from = recentActionPoint() ?? { x: to.x, y: to.y + DEFAULT_DROP_PX }
  const start = { x: from.x + gain.index * 34, y: from.y }
  const delayMs = gain.index * 160
  playFloatingText(
    { x: start.x, y: start.y - TEXT_LIFT_PX },
    `+${amountFormat.format(gain.amount)}`,
    gainColor(target),
    delayMs,
  )
  flyToGauge(target, {
    from: start,
    imagePath: gain.imagePath,
    count: gain.count,
    delayMs: delayMs + 120,
  })
}

/** Lets the credits and the goods that the player gains fly to the top bar. */
export function HudFeedback() {
  const { wallet } = useWallet()
  const { inventory, playerStation } = useStation()
  const { resources } = useCatalog()

  const credits = wallet?.balanceCredits ?? null
  const previousCreditsRef = useRef(credits)
  useEffect(() => {
    const previous = previousCreditsRef.current
    previousCreditsRef.current = credits
    if (credits === null || previous === null || credits <= previous) {
      return
    }
    const gain = takeExpectedGain('credits', credits - previous)
    if (gain === 0) {
      return
    }
    announceMoment('credits.gained')
    flyTo('credits', {
      amount: gain,
      imagePath: null,
      count: 6,
      index: 0,
    })
  }, [credits])

  const hasStation = playerStation !== null
  const previousInventoryRef = useRef<readonly InventoryRow[] | null>(null)
  useEffect(() => {
    const previous = previousInventoryRef.current
    previousInventoryRef.current = hasStation ? inventory : null
    if (previous === null || !hasStation) {
      return
    }
    const gains = goodsGained(previous, inventory, takeExpectedGain)
    if (gains.length === 0) {
      return
    }
    announceMoment('goods.gained')
    gains.forEach(({ resourceKey, amount }, index) =>
      flyTo('storage', {
        amount,
        imagePath: resources.iconPath(resourceKey),
        count: 3,
        index,
      }),
    )
  }, [hasStation, inventory, resources])

  return null
}
