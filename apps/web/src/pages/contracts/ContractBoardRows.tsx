import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { LeaderboardRow } from '../../features/contracts/contractModels'
import { formatUnits } from '../market/marketFormat'

type ContractBoardRowsProps = {
  rows: readonly LeaderboardRow[]
  /** The places that would get the reputation bonus now, zero once the week is over. They stand out. */
  bonusPlaces: number
}

const rowClassName =
  'grid grid-cols-[3rem_1fr_auto] gap-3 border-b border-slate-400/20 px-2 py-1 last:border-b-0'

/**
 * In the order the API gives. An own row without a name reads "You", and another one is a deleted
 * player's.
 */
export function ContractBoardRows({ rows, bonusPlaces }: ContractBoardRowsProps) {
  return (
    <ol className="m-0 grid list-none p-0 text-sm">
      {rows.map(({ rank, displayName, units, reputationBonus, isOwn }) => {
        const name = isOwn
          ? displayName === null
            ? t`You`
            : t`${displayName} (you)`
          : (displayName ?? t`Former player`)
        return (
          <li
            key={rank}
            aria-current={isOwn ? 'true' : undefined}
            className={`${rowClassName} ${isOwn ? 'rounded-md bg-teal-400/15 text-teal-100' : 'text-slate-200'}`}
          >
            <span
              className={rank <= bonusPlaces || reputationBonus > 0 ? 'text-amber-200' : undefined}
            >
              #{rank}
            </span>
            <span className="truncate">{name}</span>
            <span className="text-right tabular-nums">
              {formatUnits(units)}
              {reputationBonus === 0 ? null : (
                <span className="text-amber-200" title={t`Reputation bonus`}>
                  {' '}
                  <Trans>
                    +{formatUnits(reputationBonus)} rep<span className="sr-only"> bonus</span>
                  </Trans>
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
