import { useId, useState } from 'react'
import { parseWholeNumberUpTo } from '../../../components/parseWholeNumber'

type DiscardGoodsFormProps = {
  resourceName: string
  /** Units the station holds, at least 1. */
  heldUnits: number
  isActionPending: boolean
  formatAmount: (amount: number) => string
  /** Called with the units to discard once the player confirms them. */
  onDiscard: (amount: number) => void
  /** Called when the player keeps the goods. */
  onKeep: () => void
}

/**
 * The confirmation of a discard, under a resource of the storage panel: how many units to throw
 * away, everything the station holds at first, and a button that names them. Nothing comes back
 * for discarded goods, so the form says so and its other button keeps them. Until the player types
 * an amount, the field follows what the station holds, which burning and factories change.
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
      aria-label={`Discard ${resourceName}`}
      className="grid gap-2 rounded-md border border-amber-300/30 bg-amber-950/30 p-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (amount !== null) {
          onDiscard(amount)
        }
      }}
    >
      <label htmlFor={amountId} className="text-xs text-slate-200">
        Units to discard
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
          ? `A whole number from 1 to ${formatAmount(heldUnits)}.`
          : 'Discarded goods are gone for good, and nothing is paid for them.'}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80"
          onClick={onKeep}
        >
          Keep
        </button>
        <button
          type="submit"
          disabled={isActionPending || isInvalid}
          className="rounded-md border border-amber-300/40 bg-slate-800/75 px-3 py-2 text-sm text-amber-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {amount === null ? 'Discard' : `Discard ${formatAmount(amount)}`}
        </button>
      </div>
    </form>
  )
}
