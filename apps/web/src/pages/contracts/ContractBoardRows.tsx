import type { LeaderboardRow } from '../../features/contracts/contractModels'
import { formatUnits } from '../market/marketFormat'

type ContractBoardRowsProps = {
  rows: readonly LeaderboardRow[]
}

const rowClassName = 'grid grid-cols-[3rem_1fr_auto] gap-3 border-b border-slate-400/20 px-2 py-1'

/**
 * Rows of a contract's participation leaderboard (ADR-0011, section 9) in the order the API gives
 * them: more units first, and equal units by the earlier delivery. The player's own row, the one
 * the API marks (`is_own`), is marked (`aria-current`) and named "(you)"; an own row given without
 * a name reads "You". Another row without a name is a deleted player's.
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
