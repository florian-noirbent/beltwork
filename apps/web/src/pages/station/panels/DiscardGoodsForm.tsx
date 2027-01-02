import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  stationSecondaryButtonClassName,
  stationWarningButtonClassName,
} from '../../../components/styles'
import { useId, useState } from 'react'
import { parseWholeNumberUpTo } from '../../../components/parseWholeNumber'

type DiscardGoodsFormProps = {
  resourceName: string
  /** At least 1. */
  heldUnits: number
  isActionPending: boolean
  formatAmount: (amount: number) => string
  /** Called once the player confirms. */
  onDiscard: (amount: number) => void
  onKeep: () => void
}

/**
 * The confirmation of a discard. Until the player types an amount, the field follows what the
 * station holds, which burning and factories change.
 */
export function DiscardGoodsForm({
  resourceName,
  heldUnits,
  isActionPending,
  formatAmount,
  onDiscard,
  onKeep,
}: DiscardGoodsFormProps) {
  const [typedAmount, setTypedAmount] = useState<string | null>(null)
  const amountId = useId()
  const hintId = useId()
  const amount = parseWholeNumberUpTo(typedAmount ?? String(heldUnits), heldUnits)
  const isInvalid = amount === null

  return (
    <form
      aria-label={t`Discard ${resourceName}`}
      className="grid gap-2 rounded-md border border-amber-300/30 bg-amber-950/30 p-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (amount !== null) {
          onDiscard(amount)
        }
      }}
    >
      <label htmlFor={amountId} className="text-xs text-slate-200">
        <Trans>Units to discard</Trans>
      </label>
      <input
        id={amountId}
        type="number"
        inputMode="numeric"
        min={1}
        max={heldUnits}
        step={1}
        autoFocus
        value={typedAmount ?? String(heldUnits)}
        aria-invalid={isInvalid}
        aria-describedby={hintId}
        className="w-full min-w-0 rounded-md border border-slate-400/45 bg-slate-950/60 px-3 py-2 text-slate-100"
        onChange={(event) => setTypedAmount(event.target.value)}
      />
      <p id={hintId} className={`m-0 text-xs ${isInvalid ? 'text-red-300' : 'text-amber-200/80'}`}>
        {isInvalid
          ? t`A whole number from 1 to ${formatAmount(heldUnits)}.`
          : t`Discarded goods are gone for good, and nothing is paid for them.`}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={stationSecondaryButtonClassName} onClick={onKeep}>
          <Trans>Keep</Trans>
        </button>
        <button
          type="submit"
          disabled={isActionPending || isInvalid}
          className={stationWarningButtonClassName}
        >
          {amount === null ? t`Discard` : t`Discard ${formatAmount(amount)}`}
        </button>
      </div>
    </form>
  )
}
