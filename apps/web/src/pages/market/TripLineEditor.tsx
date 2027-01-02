import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { stationFieldClassName, stationSmallButtonClassName } from '../../components/styles'
import { formatUnits } from './marketFormat'

type TripLineEditorProps = {
  /** The accessible name of the line, such as `Sale of Water`. */
  label: string
  /** Such as `Sell`. */
  verb: string
  name: string
  quantity: number
  /** The most the line can take now, offered as a button. */
  maxQuantity: number
  onQuantityChange: (quantity: number) => void
  onRemove: () => void
  /** Why the API or the estimate refuses the line. */
  children?: ReactNode
}

/** One line of a trip to a hub: a quantity, filled by hand or with the most. */
export function TripLineEditor({
  label,
  verb,
  name,
  quantity,
  maxQuantity,
  onQuantityChange,
  onRemove,
  children,
}: TripLineEditorProps) {
  return (
    <li aria-label={label} className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-40 flex-1 sm:flex-none">
          <span className="text-slate-400">{verb}</span> {name}
        </span>
        <span className="flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            aria-label={t`Quantity of ${name}`}
            // A line that the player just added waits for its quantity.
            autoFocus={quantity === 0}
            value={quantity === 0 ? '' : quantity}
            onChange={(event) =>
              onQuantityChange(Math.max(0, Math.floor(Number(event.target.value) || 0)))
            }
            className={`${stationFieldClassName} mb-0 w-24`}
          />
          <button
            type="button"
            aria-label={t`Maximum of ${name}: ${formatUnits(maxQuantity)}`}
            disabled={maxQuantity === 0 || maxQuantity === quantity}
            className={stationSmallButtonClassName}
            onClick={() => onQuantityChange(maxQuantity)}
          >
            <Trans>Max {formatUnits(maxQuantity)}</Trans>
          </button>
          <button
            type="button"
            aria-label={t`Remove ${name}`}
            className={stationSmallButtonClassName}
            onClick={onRemove}
          >
            <Trans>Remove</Trans>
          </button>
        </span>
      </div>
      {children}
    </li>
  )
}
