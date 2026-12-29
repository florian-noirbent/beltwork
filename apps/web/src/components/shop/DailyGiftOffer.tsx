import type { DailyGift } from '@beltwork/contracts'
import { useState } from 'react'
import { DAILY_GIFT_IMAGE_PATH, isGiftReady } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import { formatDuration } from '../formatDuration'
import { ErrorState } from '../feedback/StateMessages'
import { stationButtonClassName } from '../styles'
import { DealContents } from './DealContents'
import { StoreImage } from './StoreImage'

const COUNTDOWN_TICK_MS = 1_000

/** The daily gift without its name, which the title of the card or of the popup shows. */
export function DailyGiftOffer({ gift }: { gift: DailyGift }) {
  const { claimGift } = useShop()
  const [status, setStatus] = useState<'idle' | 'sending' | 'failed'>('idle')
  const isReady = isGiftReady(gift)
  const nowMs = useNowMs(!isReady, COUNTDOWN_TICK_MS)
  const resetsAt = new Date(gift.resets_at)
  const leftMs = resetsAt.getTime() - nowMs

  const open = () => {
    setStatus('sending')
    claimGift().then(
      () => setStatus('idle'),
      () => setStatus('failed'),
    )
  }
  return (
    <div className="flex grow flex-col gap-3">
      <StoreImage src={DAILY_GIFT_IMAGE_PATH} />
      <p className="m-0 text-sm text-slate-300">
        One free gift a day: {formatCredits(gift.min_value_credits)} to{' '}
        {formatCredits(gift.max_value_credits)}, or a raw material worth as much.
      </p>
      {gift.received === null ? null : (
        <div role="status" className="grid gap-1.5">
          <p className="m-0 text-sm text-emerald-200">You received:</p>
          <DealContents deal={{ name: 'the daily gift', ...gift.received }} />
        </div>
      )}
      <div className="mt-auto grid gap-2">
        {isReady ? (
          <>
            <p className="m-0 font-display text-xl text-slate-50">Free</p>
            {status === 'failed' ? (
              <ErrorState message="The gift could not be opened. Please try again." />
            ) : null}
            <button
              type="button"
              onClick={open}
              disabled={status === 'sending'}
              className={stationButtonClassName}
            >
              Open the gift
            </button>
          </>
        ) : leftMs <= 0 ? (
          <p className="m-0 text-xs text-slate-300">Your next gift is on its way.</p>
        ) : (
          <p className="m-0 text-xs text-slate-300">
            Next gift in {formatDuration(leftMs / 1_000)}, at{' '}
            <time dateTime={gift.resets_at}>
              {resetsAt.toLocaleTimeString(undefined, { timeStyle: 'short' })}
            </time>
            .
          </p>
        )}
      </div>
    </div>
  )
}
