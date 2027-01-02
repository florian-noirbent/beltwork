import { Trans } from '@lingui/react/macro'
import { formatUnits } from './marketFormat'

const CRATES = 20

type CargoBarProps = {
  label: string
  units: number
  capacity: number
}

/** The hold of a freighter, as crates that pop in one after the other as the player fills it. */
export function CargoBar({ label, units, capacity }: CargoBarProps) {
  const isOver = units > capacity
  const share = units <= 0 ? 0 : Math.min(1, units / Math.max(capacity, 1))
  // The smallest load shows a crate, and only a full hold shows them all.
  const packed = share < 1 ? Math.min(CRATES - 1, Math.ceil(share * CRATES)) : CRATES
  return (
    <div className="grid gap-1">
      <span className={`text-xs ${isOver ? 'text-rose-200' : 'text-slate-300'}`}>
        <Trans>
          {label}: {formatUnits(units)} / {formatUnits(capacity)} units
        </Trans>{' '}
        {isOver ? <Trans>(too much for one freighter)</Trans> : null}
      </span>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        className={`flex gap-0.5 rounded-md border p-0.5 transition-colors ${isOver ? 'border-rose-300/50' : 'border-slate-300/20'}`}
      >
        {Array.from({ length: CRATES }, (_, index) => (
          <span
            key={index}
            className="relative h-2.5 flex-1 overflow-hidden rounded-[2px] bg-slate-800/80"
          >
            <span
              data-crate={index < packed ? 'packed' : 'empty'}
              className={`absolute inset-0 rounded-[2px] shadow-[inset_0_1px_0_rgb(255_255_255/0.35)] transition duration-200 ease-spring ${isOver ? 'bg-rose-400' : 'bg-sky-400'} ${index < packed ? '' : '-translate-y-full opacity-0'}`}
              style={{ transitionDelay: `${index * 14}ms` }}
            />
          </span>
        ))}
      </div>
    </div>
  )
}
