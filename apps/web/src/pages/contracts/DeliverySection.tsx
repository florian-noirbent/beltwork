import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ContractsSnapshot, ContractView } from '../../features/contracts/contractModels'
import { stationGate } from '../../features/contracts/contractStatus'
import type { CyclerReach } from '../../features/contracts/cyclerReach'
import type { MarketSnapshot } from '../../features/market/marketModels'
import { useStation } from '../../features/station/useStation'
import { formatDayTime, formatDurationMs } from '../market/marketFormat'
import { DeliveryForm } from './DeliveryForm'

type DeliverySectionProps = {
  contract: ContractView
  snapshot: ContractsSnapshot
  /** `null` for a player without a station. */
  reach: CyclerReach | null
  /** `null` while it loads. */
  market: MarketSnapshot | null
  nowMs: number
  onCommitted: () => void
}

/** The delivery form, or the one line that says why this station cannot deliver. */
export function DeliverySection({
  contract,
  snapshot,
  reach,
  market,
  nowMs,
  onCommitted,
}: DeliverySectionProps) {
  const { buildings } = useStation()
  const { unlocked, tradeDockLevel, minTradeDockLevel } = stationGate(snapshot.gate, buildings)

  if (snapshot.station === null || reach === null) {
    return (
      <p className="m-0 text-sm text-amber-200">
        <Trans>You have no station yet.</Trans>
      </p>
    )
  }
  if (!unlocked) {
    return (
      <p role="status" className="m-0 text-sm text-amber-200">
        <Trans>
          Deliveries need a Trade Dock at level {minTradeDockLevel} (yours: {tradeDockLevel}).
        </Trans>
      </p>
    )
  }
  const { tripNow, closestApproachAtMs, tripAtClosestApproach } = reach
  return (
    <section aria-label={t`Send a delivery`} className="grid gap-2">
      <DeliveryForm
        contract={contract}
        week={snapshot.week}
        station={snapshot.station}
        tradeDock={market?.tradeDock ?? null}
        trips={market?.trips ?? null}
        nowMs={nowMs}
        onCommitted={onCommitted}
      />
      {tripNow === null ? (
        <p role="status" className="m-0 text-xs text-amber-200">
          <Trans>The cycler is out of reach until next week.</Trans>
        </p>
      ) : (
        <p className="m-0 text-xs text-slate-300">
          <Trans>Cycler: {formatDurationMs(tripNow.outboundMs)} away</Trans>
          {closestApproachAtMs <= nowMs || tripAtClosestApproach === null ? null : (
            <>
              {' · '}
              <Trans>
                nearest {formatDayTime(closestApproachAtMs)} (
                {formatDurationMs(tripAtClosestApproach.outboundMs)})
              </Trans>
            </>
          )}
        </p>
      )}
    </section>
  )
}
