import type { LeaderboardRow } from '../../features/contracts/contractModels'
import { formatUnits } from '../market/marketFormat'

type ContractBoardRowsProps = {
  rows: readonly LeaderboardRow[]
}

const rowClassName = 'grid grid-cols-[3rem_1fr_auto] gap-3 border-b border-slate-400/20 px-2 py-1'

/**
 * In the order the API gives. An own row without a name reads "You", and another one is a deleted
 * player's.
 */
export function ContractBoardRows({ rows }: ContractBoardRowsProps) {
  return (
    <ol className="grid text-sm">
      {rows.map((row) => {
        const isOwn = row.isOwn
        const name = isOwn
          ? `${row.displayName ?? 'You'}${row.displayName === null ? '' : ' (you)'}`
          : (row.displayName ?? 'Former player')
        return (
          <li
            key={row.rank}
            aria-current={isOwn ? 'true' : undefined}
            className={`${rowClassName} ${isOwn ? 'rounded-md bg-teal-400/15 text-teal-100' : 'text-slate-200'}`}
          >
            <span>#{row.rank}</span>
            <span className="truncate">{name}</span>
            <span className="text-right tabular-nums">{formatUnits(row.units)} units</span>
          </li>
        )
      })}
    </ol>
  )
}
