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

/**
 * One rig out of the docks: its phase, its cargo, the mining rate its launch fixed, when its
 * current phase ends and when it is home (`operationHomeAtMs`), and a recall button while it
 * flies out or mines.
 */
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
      <p className="m-0 text-xs text-slate-300">Op #{operation.id.slice(0, 8)}</p>
      <p className="m-0 font-semibold text-sky-100">{statusLabel(operation.status)}</p>
      {showAsteroidId ? (
        <p className="m-0 text-xs text-slate-300">Asteroid: {operation.asteroidId}</p>
      ) : null}
      <p className="m-0 text-xs text-slate-300">
        Cargo: {displayCargo}/{operation.cargoCapacity}
      </p>
      <p className="m-0 text-xs text-slate-300">
        Mining rate: {formatMiningRate(operation.miningRateUnitsPerMin)}
      </p>
      {operation.status !== 'returning' && Number.isFinite(phaseFinishAtMs) ? (
        <p className="m-0 text-xs text-slate-300">
          {phaseEndLabel(operation.status)} {formatArrival(phaseFinishAtMs, nowMs)}
        </p>
      ) : null}
      {homeAtMs === null ? null : (
        <p className="m-0 text-xs text-slate-300">Home {formatArrival(homeAtMs, nowMs)}</p>
      )}

      {operation.status === 'flying_to_destination' || operation.status === 'returning' ? (
        <>
          <ProgressBar progress={progress} colorClassName="bg-sky-400" />
          <p className="m-0 text-xs text-slate-300">
            Estimated remaining units: {operation.estimatedAsteroidRemainingUnits ?? 'n/a'}
          </p>
        </>
      ) : null}

      {operation.status === 'mining' ? (
        <>
          <ProgressBar progress={progress} colorClassName="bg-blue-500" />
          <p className="m-0 text-xs text-slate-300">
            Units left after launch: {operation.asteroidRemainingUnitsAtLaunch ?? 'n/a'}
          </p>
        </>
      ) : null}

      <button
        type="button"
        disabled={isActionPending || !canRecall}
        className="rounded-md border border-slate-300/20 bg-slate-800/75 px-3 py-1 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          onRecall(operation.id)
        }}
      >
        Recall
      </button>
    </li>
  )
}
