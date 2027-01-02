import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSmallButtonClassName } from '../styles'
import { LIVE_PROGRESS_TICK_MS, useNowMs } from '../../hooks/useNowMs'
import type { ActiveMiningOperationRow } from '../../types/app'
import { ProgressBar } from '../ProgressBar'
import { liveCargoAmount, operationProgress, statusLabel } from './miningOperationProgress'
import { formatMiningRate } from './miningRate'
import { formatArrival, operationHomeAtMs, phaseEndLabel } from './miningTrip'

type MiningOperationCardProps = {
  operation: ActiveMiningOperationRow
  isActionPending: boolean
  onRecall: (operationId: string) => void
  showAsteroidId?: boolean
}

export function MiningOperationCard({
  operation,
  isActionPending,
  onRecall,
  showAsteroidId = true,
}: MiningOperationCardProps) {
  const nowMs = useNowMs(true, LIVE_PROGRESS_TICK_MS)
  const progress = operationProgress(operation, nowMs)
  const displayCargo = liveCargoAmount(operation, progress)
  const canRecall = operation.status === 'flying_to_destination' || operation.status === 'mining'
  const phaseFinishAtMs =
    operation.phaseFinishAt === null ? Number.NaN : Date.parse(operation.phaseFinishAt)
  const homeAtMs = operationHomeAtMs(operation)

  return (
    <li className="grid gap-2 rounded-md border border-slate-600/35 bg-slate-900/70 p-2">
      <p className="m-0 text-xs text-slate-300">
        <Trans>Op #{operation.id.slice(0, 8)}</Trans>
      </p>
      <p className="m-0 font-semibold text-sky-100">{statusLabel(operation.status)}</p>
      {showAsteroidId ? (
        <p className="m-0 text-xs text-slate-300">
          <Trans>Asteroid: {operation.asteroidId}</Trans>
        </p>
      ) : null}
      <p className="m-0 text-xs text-slate-300">
        <Trans>
          Cargo: {displayCargo}/{operation.cargoCapacity}
        </Trans>
      </p>
      <p className="m-0 text-xs text-slate-300">
        <Trans>Mining rate: {formatMiningRate(operation.miningRateUnitsPerMin)}</Trans>
      </p>
      {operation.status !== 'returning' && Number.isFinite(phaseFinishAtMs) ? (
        <p className="m-0 text-xs text-slate-300">
          {phaseEndLabel(operation.status)} {formatArrival(phaseFinishAtMs, nowMs)}
        </p>
      ) : null}
      {homeAtMs === null ? null : (
        <p className="m-0 text-xs text-slate-300">
          <Trans>Home {formatArrival(homeAtMs, nowMs)}</Trans>
        </p>
      )}

      {operation.status === 'flying_to_destination' || operation.status === 'returning' ? (
        <>
          <ProgressBar progress={progress} colorClassName="bg-sky-400" isRunning />
          <p className="m-0 text-xs text-slate-300">
            <Trans>
              Estimated remaining units: {operation.estimatedAsteroidRemainingUnits ?? t`n/a`}
            </Trans>
          </p>
        </>
      ) : null}

      {operation.status === 'mining' ? (
        <>
          <ProgressBar progress={progress} colorClassName="bg-blue-500" isRunning />
          <p className="m-0 text-xs text-slate-300">
            <Trans>
              Units left after launch: {operation.asteroidRemainingUnitsAtLaunch ?? t`n/a`}
            </Trans>
          </p>
        </>
      ) : null}

      <button
        type="button"
        disabled={isActionPending || !canRecall}
        className={stationSmallButtonClassName}
        onClick={() => {
          onRecall(operation.id)
        }}
      >
        <Trans>Recall</Trans>
      </button>
    </li>
  )
}
