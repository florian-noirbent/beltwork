import { useState } from 'react'
import { newIdempotencyKey } from '../../../api/contractClient'
import { CrateContents } from '../../../components/station/CrateContents'
import { trackAction } from '../../../features/effects/actionFeedback'
import { sendHelpCrate } from '../../../features/help/api'
import { helpErrorMessage } from '../../../features/help/helpErrors'
import { activeTripCount } from '../../../features/market/tripEstimate'
import type { MarketFeed } from '../../../features/market/useMarketFeed'
import { useStation } from '../../../features/station/useStation'
import type { HelpRequest, MapPanelContext } from '../../../types/app'
import { formatUnits } from '../../market/marketFormat'
import { useFreighterDeparture } from '../../market/useFreighterDeparture'
import { CostList } from '../../station/panels/construction/CostList'
import { toCostLines } from '../../station/panels/construction/constructionOrder'

type HelpCrateCardProps = {
  request: HelpRequest
  context: MapPanelContext
}

/**
 * The crate that another player waits for: a click anywhere on it sends the whole of it, without a
 * confirmation. Mount it with the request as key.
 */
export function HelpCrateCard({ request, context: { market, onHelpSent } }: HelpCrateCardProps) {
  const { inventory } = useStation()
  const depart = useFreighterDeparture()
  // A crate is sent once, so every try is the same order.
  const [idempotencyKey] = useState(newIdempotencyKey)
  const [step, setStep] = useState<'ready' | 'sending' | 'sent'>('ready')
  const [error, setError] = useState<string | null>(null)

  const lines = toCostLines(request.resources, inventory)
  const units = request.resources.reduce((sum, { amount }) => sum + amount, 0)
  const blocker = shipBlocker(market, units)
  const isShort = lines.some(({ shortfall }) => shortfall > 0)
  const isDisabled = blocker !== null || isShort || step !== 'ready'

  async function send() {
    setStep('sending')
    setError(null)
    try {
      await trackAction(sendHelpCrate(request.id, idempotencyKey), 'freighter.sent')
      depart()
      setStep('sent')
    } catch (refusal) {
      setStep('ready')
      setError(helpErrorMessage(refusal))
    }
    // After a refusal too: it means that the page is behind.
    onHelpSent()
  }

  if (step === 'sent') {
    return (
      <p role="status" className="m-0 text-emerald-200">
        Help crate sent: +{formatUnits(request.reputation)} belt reputation
      </p>
    )
  }
  return (
    <section
      aria-label="Help crate"
      className={`bw-press-card relative rounded-xl ${isDisabled ? 'bg-slate-700/25' : 'bg-emerald-400/10'}`}
    >
      <button
        type="button"
        aria-label="Send the help crate"
        disabled={isDisabled}
        onClick={() => void send()}
        className="absolute inset-0 cursor-pointer rounded-xl transition hover:bg-emerald-400/12 active:bg-emerald-400/20 disabled:cursor-not-allowed disabled:bg-transparent"
      />
      <div className="pointer-events-none relative grid gap-1.5 px-3 py-2.5">
        <p className="m-0 flex items-baseline justify-between gap-2">
          <span className={`font-medium ${isDisabled ? 'text-slate-300' : 'text-emerald-100'}`}>
            Send help crate
          </span>
          <span className="text-xs text-slate-200">
            +{formatUnits(request.reputation)} belt reputation
          </span>
        </p>
        <CostList lines={lines} />
        {(error ?? blocker) === null ? null : (
          <p role={error === null ? undefined : 'alert'} className="m-0 text-xs text-amber-200">
            {error ?? blocker}
          </p>
        )}
      </div>
    </section>
  )
}

/** Why no trade ship can take the crate now. `null` also while the ships load. */
function shipBlocker({ snapshot }: MarketFeed, units: number): string | null {
  if (snapshot === null) {
    return null
  }
  const { tradeDock, trips } = snapshot
  if (tradeDock === null) {
    return 'Needs a Trade Dock'
  }
  if (units > tradeDock.cargoUnits) {
    return `Too large for your trade ships (${formatUnits(units)} / ${formatUnits(tradeDock.cargoUnits)} units)`
  }
  return trips !== null && activeTripCount(trips) >= tradeDock.maxActiveFreighters
    ? 'Every trade ship is away'
    : null
}

/** What the player's own station asks for. */
export function OwnHelpRequest({ request }: { request: HelpRequest }) {
  return (
    <section aria-label="Your help request" className="grid gap-2">
      <p className="m-0 text-emerald-200">You wait for this help crate</p>
      <CrateContents resources={request.resources} />
    </section>
  )
}
