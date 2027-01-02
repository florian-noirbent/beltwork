import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { DailyGift } from '@beltwork/contracts'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { effectColors, playRing, playSparks } from '../../features/effects/effectsStage'
import { centerOf } from '../../features/effects/elementEffects'
import { flyContents } from '../../features/effects/gainFlight'
import { announceMoment } from '../../features/effects/gameMoments'
import { prefersReducedMotion } from '../../features/effects/motionPreference'
import { CLOSED_GIFT_IMAGE_PATH, isGiftReady } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import { ProgressRing } from '../effects/ProgressRing'
import { formatDuration } from '../formatDuration'
import { ErrorState } from '../feedback/StateMessages'
import { stationButtonClassName } from '../styles'
import { DealContents } from './DealContents'
import { GiftPod } from './GiftPod'
import { dateLocale } from '../../i18n/format'

const COUNTDOWN_TICK_MS = 1_000
const GIFT_PERIOD_MS = 24 * 60 * 60 * 1_000

/** When the pod bursts, as in the keyframes `pod-open` of `index.css`. */
const BURST_MS = 540
const CONTENTS_AFTER_MS = BURST_MS + 80
/** Once the amount has counted up and could be read. */
const FLIGHT_AFTER_MS = CONTENTS_AFTER_MS + 950

type OpeningStatus = 'idle' | 'sending' | 'opened' | 'failed'

/** The daily gift without its name, which the title of the card or of the popup shows. */
export function DailyGiftOffer({ gift }: { gift: DailyGift }) {
  const { claimGift } = useShop()
  const [status, setStatus] = useState<OpeningStatus>('idle')
  const isReady = isGiftReady(gift)
  const nowMs = useNowMs(!isReady, COUNTDOWN_TICK_MS)
  const resetsAt = new Date(gift.resets_at)
  const leftMs = resetsAt.getTime() - nowMs
  // The gift can arrive a moment before its request is marked as done here.
  const isOpening = !isReady && (status === 'sending' || status === 'opened')
  const { podRef, contentsRef } = useOpeningEffects(gift, isOpening)

  const open = () => {
    setStatus('sending')
    claimGift().then(
      () => setStatus('opened'),
      () => setStatus('failed'),
    )
  }
  return (
    <div className="flex grow flex-col gap-3">
      <GiftPod
        ref={podRef}
        state={
          isOpening ? 'opening' : !isReady ? 'open' : status === 'sending' ? 'rattling' : 'closed'
        }
      />
      <p className="m-0 text-sm text-slate-300">
        <Trans>
          One free gift a day: {formatCredits(gift.min_value_credits)} to{' '}
          {formatCredits(gift.max_value_credits)}, or a raw material worth as much.
        </Trans>
      </p>
      {gift.received === null ? null : (
        <div role="status" className="grid gap-1.5">
          <p className="m-0 text-sm text-emerald-200">
            <Trans>You received:</Trans>
          </p>
          <div className={isOpening ? '[&>ul]:text-lg' : undefined}>
            <DealContents
              deal={{ name: t`the daily gift`, ...gift.received }}
              revealAfterMs={isOpening ? CONTENTS_AFTER_MS : null}
              countsUp={isOpening}
              listRef={contentsRef}
            />
          </div>
        </div>
      )}
      <div className="mt-auto grid gap-2">
        {isReady ? (
          <>
            <p className="m-0 font-display text-xl text-slate-50">
              <Trans>Free</Trans>
            </p>
            {status === 'failed' ? (
              <ErrorState message={t`The gift could not be opened. Please try again.`} />
            ) : null}
            <button
              type="button"
              onClick={open}
              disabled={status === 'sending'}
              className={stationButtonClassName}
            >
              <Trans>Open the gift</Trans>
            </button>
          </>
        ) : leftMs <= 0 ? (
          <p className="m-0 text-xs text-slate-300">
            <Trans>Your next gift is on its way.</Trans>
          </p>
        ) : (
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="relative grid size-12 shrink-0 place-items-center">
              <img
                src={CLOSED_GIFT_IMAGE_PATH}
                alt=""
                className="size-9 rounded-full object-cover opacity-60"
              />
              <ProgressRing
                share={1 - leftMs / GIFT_PERIOD_MS}
                className="absolute inset-0 text-amber-300"
              />
            </span>
            <p className="m-0 text-xs text-slate-300">
              <Trans>
                Next gift in {formatDuration(leftMs / 1_000)}, at{' '}
                <time dateTime={gift.resets_at}>
                  {resetsAt.toLocaleTimeString(dateLocale(), { timeStyle: 'short' })}
                </time>
                .
              </Trans>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

/** The burst of the pod, then the flight of what was in it to the top bar. */
function useOpeningEffects(gift: DailyGift, isOpening: boolean) {
  const { resources } = useCatalog()
  const podRef = useRef<HTMLDivElement>(null)
  const contentsRef = useRef<HTMLUListElement>(null)

  const burst = useEffectEvent(() => {
    announceMoment('gift.opened')
    if (podRef.current !== null) {
      const at = centerOf(podRef.current)
      playRing(at, { color: effectColors.brass, reach: 200 })
      playSparks(at, { color: effectColors.brass, count: 26, reach: 170 })
    }
  })
  const fly = useEffectEvent(() => {
    if (contentsRef.current !== null && gift.received !== null) {
      flyContents(contentsRef.current, gift.received, resources.iconPath)
    }
  })

  useEffect(() => {
    if (!isOpening) {
      return
    }
    const isInstant = prefersReducedMotion()
    const burstTimer = setTimeout(() => burst(), isInstant ? 0 : BURST_MS)
    const flightTimer = setTimeout(() => fly(), isInstant ? 0 : FLIGHT_AFTER_MS)
    return () => {
      clearTimeout(burstTimer)
      clearTimeout(flightTimer)
    }
  }, [isOpening])

  return { podRef, contentsRef }
}
