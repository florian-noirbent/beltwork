import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useContext, useEffect, useRef, useState } from 'react'
import { announceMoment } from '../../features/effects/gameMoments'
import { centerOf } from '../../features/effects/elementEffects'
import { effectColors, playRing, playSparks } from '../../features/effects/effectsStage'
import {
  clearRewardCards,
  dismissRewardCard,
  useNextRewardCard,
  type RewardCard,
} from '../../features/effects/rewardCards'
import { useLeaveGhost } from '../../hooks/useLeaveGhost'
import { UiIcon } from '../icons/UiIcon'
import { PopupQueueContext } from '../popup/popupQueueContext'
import { DrawnTick } from './DrawnTick'
import { ProgressRing } from './ProgressRing'

const VISIBLE_MS = 4_500

/** The rewards that do not stop the player, one at a time over the page. A press goes through them. */
export function RewardCards() {
  const next = useNextRewardCard()
  const isPopupOpen = useContext(PopupQueueContext)?.current != null
  // A card waits for an open popup, but one that shows stays when a popup opens.
  const [shownId, setShownId] = useState<number | null>(null)
  if (next !== null && next.id !== shownId && !isPopupOpen) {
    setShownId(next.id)
  }

  // The next player to sign in did not earn them.
  useEffect(() => clearRewardCards, [])

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-3 bottom-16 z-50 flex justify-center lg:left-72"
    >
      {next !== null && next.id === shownId ? (
        <Card key={next.id} card={next} onClose={() => dismissRewardCard(next.id)} />
      ) : null}
    </div>
  )
}

function leave(ghost: HTMLElement): Animation {
  return ghost.animate(
    { opacity: [1, 0], translate: ['0', '0 24px'] },
    { duration: 240, easing: 'ease-in', fill: 'forwards' },
  )
}

function Card({ card, onClose }: { card: RewardCard; onClose: () => void }) {
  const ref = useLeaveGhost<HTMLDivElement>({ zIndex: 50, leave })
  const badgeRef = useRef<HTMLSpanElement>(null)
  const { moment } = card

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    const timer = setTimeout(() => onCloseRef.current(), VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    announceMoment(moment)
    if (badgeRef.current !== null) {
      const at = centerOf(badgeRef.current)
      playRing(at, { color: effectColors.mint, reach: 90, delayMs: 180 })
      playSparks(at, { color: effectColors.mint, count: 22, reach: 90, delayMs: 180 })
    }
  }, [moment])

  return (
    <div
      ref={ref}
      className="flex max-w-md animate-popup-in items-center gap-4 rounded-2xl border border-emerald-300/40 bg-[linear-gradient(160deg,rgb(8_30_32/0.97),rgb(10_20_36/0.97))] py-3 pr-3 pl-4 shadow-[0_24px_60px_rgb(0_0_0/0.55),0_0_40px_rgb(90_214_160/0.2)]"
    >
      <span ref={badgeRef} className="relative grid size-12 shrink-0 place-items-center">
        {card.progress === null ? null : (
          <ProgressRing
            share={card.progress.done / card.progress.total}
            className="absolute inset-0 text-emerald-300"
          />
        )}
        <DrawnTick className="size-6 text-emerald-200" />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="flex items-baseline gap-2 text-[11px] font-medium tracking-[0.16em] text-emerald-200 uppercase">
          {card.title}
          {card.progress === null ? null : (
            <span className="tracking-normal text-slate-300 normal-case">
              <Trans>
                {card.progress.done} of {card.progress.total}
              </Trans>
            </span>
          )}
        </span>
        <span className="font-display text-base text-slate-50">{card.text}</span>
        {card.detail === null ? null : (
          <span className="text-xs text-slate-300">{card.detail}</span>
        )}
      </span>
      <button
        type="button"
        aria-label={t`Close`}
        onClick={onClose}
        className="pointer-events-auto -my-1 cursor-pointer self-start rounded-lg p-2 text-slate-300 transition hover:bg-slate-700/60 hover:text-slate-50"
      >
        <UiIcon name="close" className="size-4" />
      </button>
    </div>
  )
}
