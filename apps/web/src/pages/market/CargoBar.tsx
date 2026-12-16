import { ProgressBar } from '../../components/ProgressBar'
import { formatUnits } from './marketFormat'

type CargoBarProps = {
  label: string
  units: number
  capacity: number
}

/**
 * The units one leg of a freighter trip carries against the freighter's capacity, red when it
 * carries too much.
 */
export function CargoBar({ label, units, capacity }: CargoBarProps) {
  const isOver = units > capacity
  return (
    <div className="grid gap-1">
      <span className={`text-xs ${isOver ? 'text-rose-200' : 'text-slate-300'}`}>
        {label}: {formatUnits(units)} / {formatUnits(capacity)} units
        {isOver ? ' (too much for one freighter)' : ''}
      </span>
      <ProgressBar
        progress={units / capacity}
        colorClassName={isOver ? 'bg-rose-400' : 'bg-sky-400'}
        label={label}
      />
    </div>
  )
}
