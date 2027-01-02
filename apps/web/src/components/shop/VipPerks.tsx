import { t } from '@lingui/core/macro'
import type { ShopVip } from '@beltwork/contracts'
import { UiIcon } from '../icons/UiIcon'
import { perkClassName, perkListClassName, perkRevealAt } from './perkStyles'

type VipPerksProps = {
  vip: ShopVip
  /** The perks light up one after the other, the first after this time. By default all are lit. */
  revealAfterMs?: number | null
}

export function VipPerks({ vip, revealAfterMs = null }: VipPerksProps) {
  return (
    <ul aria-label={t`What ${vip.name} gives`} className={perkListClassName}>
      {vip.perks.map((perk, index) => {
        const reveal = perkRevealAt(revealAfterMs, index)
        return (
          <li
            key={perk}
            className={`${perkClassName} ${reveal === null ? '' : 'animate-light-up'}`}
            style={reveal?.style}
          >
            <UiIcon name="check" className="size-5 shrink-0 text-emerald-300" />
            {perk}
          </li>
        )
      })}
    </ul>
  )
}
