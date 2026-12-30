import { useEffect, useRef } from 'react'
import { recentActionPoint } from '../../features/effects/actionFeedback'
import {
  bump,
  centerOf,
  findEffectTarget,
  type EffectTarget,
} from '../../features/effects/elementEffects'
import {
  effectColors,
  playFlight,
  playFloatingText,
  playSparks,
} from '../../features/effects/effectsStage'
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
  gain: { amount: number; imagePath: string | null; color: string; count: number; index: number },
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
    gain.color,
    delayMs,
  )
  playFlight({
    from: start,
    to,
    imagePath: gain.imagePath,
    count: gain.count,
    delayMs: delayMs + 120,
    onArrive: () => {
      bump(element)
      playSparks(to, { color: gain.color, count: 10, reach: 34 })
    },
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
    announceMoment('credits.gained')
    flyTo('credits', {
      amount: credits - previous,
      imagePath: null,
      color: effectColors.brass,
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
    const gains = goodsGained(previous, inventory)
    if (gains.length === 0) {
      return
    }
    announceMoment('goods.gained')
    gains.forEach(({ resourceKey, amount }, index) =>
      flyTo('storage', {
        amount,
        imagePath: resources.iconPath(resourceKey),
        color: effectColors.signal,
        count: 3,
        index,
      }),
    )
  }, [hasStation, inventory, resources])

  return null
}
