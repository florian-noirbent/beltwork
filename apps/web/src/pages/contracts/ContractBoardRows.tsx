import type { LeaderboardRow } from '../../features/contracts/contractModels'
import { formatUnits } from '../market/marketFormat'

type ContractBoardRowsProps = {
  rows: readonly LeaderboardRow[]
  /** The player's rank on the board, or `null` when they delivered nothing. */
  ownRank: number | null
}

const rowClassName = 'grid grid-cols-[3rem_1fr_auto] gap-3 border-b border-slate-400/20 px-2 py-1'

/**
 * Rows of a contract's participation leaderboard (ADR-0011, section 9) in the order the API gives
 * them: more units first, and equal units by the earlier delivery. The player's own row, the one
 * at the rank of their contribution, is marked (`aria-current`) and named "(you)"; a row given
 * without a name there is the player's own and reads "You". Another row without a name is a
 * deleted player's.
 */
export function ContractBoardRows({ rows, ownRank }: ContractBoardRowsProps) {
  return (
    <ol className="grid text-sm">
      {rows.map((row) => {
        const isOwn = row.rank === ownRank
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
