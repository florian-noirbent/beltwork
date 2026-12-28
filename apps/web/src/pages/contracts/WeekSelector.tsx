import { useId } from 'react'
import { contractWeekParam, pastWeekOpenings } from '../../features/contracts/contractLinks'
import { stationFieldClassName, stationLabelClassName } from '../../components/styles'

type WeekSelectorProps = {
  /** The UTC date of a past week, or `null` for the current week. */
  week: string | null
  nowMs: number
  /** With the UTC date of a past week, or `null` for the current week. */
  onSelect: (week: string | null) => void
}

const CURRENT_WEEK_VALUE = 'current'

export function WeekSelector({ week, nowMs, onSelect }: WeekSelectorProps) {
  const id = useId()
  const pastWeeks = pastWeekOpenings(nowMs).map(contractWeekParam)
  const options = week === null || pastWeeks.includes(week) ? pastWeeks : [week, ...pastWeeks]
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className={stationLabelClassName}>
        Week
      </label>
      <select
        id={id}
        value={week ?? CURRENT_WEEK_VALUE}
        onChange={(event) =>
          onSelect(event.target.value === CURRENT_WEEK_VALUE ? null : event.target.value)
        }
        className={stationFieldClassName}
      >
        <option value={CURRENT_WEEK_VALUE}>This week</option>
        {options.map((value) => (
          <option key={value} value={value}>
            Week of {value}
          </option>
        ))}
      </select>
    </div>
  )
}
