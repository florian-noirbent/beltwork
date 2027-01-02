import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useId, useMemo, useState } from 'react'
import type { InventoryRow, ProductionOrder } from '../../../../types/app'
import { formatDuration } from '../../../../components/formatDuration'
import { toProductionOrder, type BlueprintOption, type ProductionMode } from './factoryPanelModel'
import { RecipeLines } from './RecipeLines'
import { EmptyState } from '../../../../components/feedback/StateMessages'
import { stationButtonClassName } from '../../../../components/styles'

type ProductionOrderFormProps = {
  options: readonly BlueprintOption[]
  initialBlueprintId: string | null
  /** Bounds the batch count input. */
  maxBatchCycles: number
  inventory: readonly InventoryRow[]
  /** Whether the building has a running or blocked job, which must be stopped before a start. */
  hasActiveJob: boolean
  isActionPending: boolean
  onStart: (order: ProductionOrder) => void
}

const optionClassName =
  'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm transition'

/** Locked blueprints are listed but cannot be picked. */
export function ProductionOrderForm({
  options,
  initialBlueprintId,
  maxBatchCycles,
  inventory,
  hasActiveJob,
  isActionPending,
  onStart,
}: ProductionOrderFormProps) {
  const [selectedBlueprintId, setSelectedBlueprintId] = useState(initialBlueprintId)
  const [mode, setMode] = useState<ProductionMode>('continuous')
  const [batchCountText, setBatchCountText] = useState('1')
  const batchCountId = useId()
  const batchHintId = useId()
  const lockHintIdPrefix = useId()

  const heldByResource = useMemo(
    () => new Map(inventory.map((row) => [row.resourceKey, row.amount])),
    [inventory],
  )
  const selected = options.find(
    (option) => option.blueprint.id === selectedBlueprintId && !option.isLocked,
  )
  const order = toProductionOrder(
    selected?.blueprint.id ?? null,
    mode,
    batchCountText,
    maxBatchCycles,
  )
  const isBatchCountInvalid = mode === 'batch' && selected !== undefined && order === null

  if (options.length === 0) {
    return (
      <EmptyState>
        <Trans>No blueprint runs in this building.</Trans>
      </EmptyState>
    )
  }

  return (
    <form
      aria-label={t`New production order`}
      className="grid gap-3 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100"
      onSubmit={(event) => {
        event.preventDefault()
        if (order !== null) {
          onStart(order)
        }
      }}
    >
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-1 text-slate-200">
          <Trans>Blueprint</Trans>
        </legend>
        {options.map(({ blueprint, isLocked }) => {
          const lockHintId = `${lockHintIdPrefix}-${blueprint.id}`
          return (
            <label
              key={blueprint.id}
              data-guide={
                isLocked || blueprint.id === selectedBlueprintId
                  ? undefined
                  : `blueprint:${blueprint.id}`
              }
              className={`${optionClassName} ${
                isLocked
                  ? 'cursor-not-allowed border-slate-600/30 bg-slate-900/40 text-slate-400'
                  : blueprint.id === selectedBlueprintId
                    ? 'cursor-pointer border-teal-300/60 bg-teal-900/40'
                    : 'cursor-pointer border-slate-300/20 bg-slate-800/75 hover:bg-slate-700/80'
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="blueprint"
                  value={blueprint.id}
                  aria-label={blueprint.name}
                  aria-describedby={isLocked ? lockHintId : undefined}
                  checked={blueprint.id === selectedBlueprintId}
                  disabled={isLocked}
                  onChange={() => setSelectedBlueprintId(blueprint.id)}
                />
                {blueprint.name}
              </span>
              {isLocked ? (
                <span id={lockHintId} className="text-xs">
                  <Trans>Requires level {blueprint.minBuildingLevel}</Trans>
                </span>
              ) : null}
            </label>
          )
        })}
      </fieldset>

      {selected ? (
        <div className="grid gap-2" aria-label={t`Recipe`} role="group">
          <RecipeLines
            title={t`Inputs per cycle`}
            lines={selected.blueprint.inputs}
            heldByResource={heldByResource}
          />
          <RecipeLines title={t`Outputs per cycle`} lines={selected.blueprint.outputs} />
          <p className="m-0 text-xs text-slate-300">
            <Trans>
              Base cycle time: {formatDuration(selected.blueprint.baseDurationSec)}, before the
              building speed and the station efficiency.
            </Trans>
          </p>
        </div>
      ) : (
        <EmptyState>
          <Trans>No blueprint is available at this level yet.</Trans>
        </EmptyState>
      )}

      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-1 text-slate-200">
          <Trans>Mode</Trans>
        </legend>
        <div className="flex gap-4">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              value="continuous"
              checked={mode === 'continuous'}
              onChange={() => setMode('continuous')}
            />
            <Trans>Continuous</Trans>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              value="batch"
              checked={mode === 'batch'}
              onChange={() => setMode('batch')}
            />
            <Trans>Batch</Trans>
          </label>
        </div>
        {mode === 'batch' ? (
          <div className="grid gap-1">
            <label htmlFor={batchCountId} className="text-slate-200">
              <Trans>Cycles</Trans>
            </label>
            <input
              id={batchCountId}
              type="number"
              inputMode="numeric"
              min={1}
              max={maxBatchCycles}
              step={1}
              value={batchCountText}
              aria-invalid={isBatchCountInvalid}
              aria-describedby={batchHintId}
              className="rounded-md border border-slate-400/45 bg-slate-950/60 px-3 py-2 text-slate-100"
              onChange={(event) => setBatchCountText(event.target.value)}
            />
            <p
              id={batchHintId}
              className={`m-0 text-xs ${isBatchCountInvalid ? 'text-rose-300' : 'text-slate-400'}`}
            >
              <Trans>A whole number from 1 to {maxBatchCycles}.</Trans>
            </p>
          </div>
        ) : null}
      </fieldset>

      <button
        type="submit"
        data-guide={selectedBlueprintId === null ? undefined : `produce:${selectedBlueprintId}`}
        disabled={isActionPending || hasActiveJob || order === null}
        className={`${stationButtonClassName} text-sm disabled:cursor-not-allowed disabled:opacity-60 disabled:grayscale`}
      >
        <Trans>Start production</Trans>
      </button>
    </form>
  )
}
