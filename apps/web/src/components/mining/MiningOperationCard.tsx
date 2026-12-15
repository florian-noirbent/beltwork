import type { ActiveMiningOperationRow } from '../../types/app'
import { liveCargoAmount, operationProgress, statusLabel } from './miningOperationProgress'
import { formatMiningRate } from './miningRate'

type MiningOperationCardProps = {
  operation: ActiveMiningOperationRow
  uiNowMs: number
  isActionPending: boolean
  onRecall: (operationId: string) => void
  showAsteroidId?: boolean
}

export function MiningOperationCard({
  operation,
  uiNowMs,
  isActionPending,
  onRecall,
  showAsteroidId = true,
}: MiningOperationCardProps) {
  const progress = operationProgress(operation, uiNowMs)
  const displayCargo = liveCargoAmount(operation, progress)
  const canRecall = operation.status === 'flying_to_destination' || operation.status === 'mining'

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
        className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-1 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          onRecall(operation.id)
        }}
      >
        Recall
      </button>
    </li>
  )
}

function ProgressBar(props: { progress: number; colorClassName: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-slate-800">
      <div
        className={`h-full ${props.colorClassName}`}
        style={{ width: `${Math.round(Math.max(0, Math.min(1, props.progress)) * 100)}%` }}
      />
    </div>
  )
}
