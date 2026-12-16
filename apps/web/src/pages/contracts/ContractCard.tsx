import { Link } from 'react-router-dom'
import { ProgressBar } from '../../components/ProgressBar'
import { useCatalog } from '../../features/catalog/useCatalog'
import { contractDeliveryPath } from '../../features/contracts/contractLinks'
import type { ContractView, ContractWeekView } from '../../features/contracts/contractModels'
import {
  contractChange,
  contractState,
  weekTimeLeftMs,
  type ChangeDirection,
} from '../../features/contracts/contractStatus'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatDayTime, formatDurationMs, formatUnits } from '../market/marketFormat'
import { stationButtonClassName } from '../styles'
import { ContractBoardRows } from './ContractBoardRows'

type ContractCardProps = {
  contract: ContractView
  week: ContractWeekView
  nowMs: number
  /** Whether the "Deliver" link is offered: the contract and the station can take a delivery now. */
  canDeliver: boolean
  /** The address of the contract's full board. */
  boardPath: string
}

const DIRECTION_WORDS: Record<ChangeDirection, string> = {
  up: 'up from',
  down: 'down from',
  same: 'unchanged from',
}

/**
 * One contract: its resource, its reward per unit, a progress bar of the units delivered against
 * the demand, the time left, the player's own contribution, how it changed from the week before,
 * and the top of its leaderboard with the player's own row and a link to the full board. "Deliver"
 * opens the trip builder for the cycler with a line for this contract.
 */
export function ContractCard({ contract, week, nowMs, canDeliver, boardPath }: ContractCardProps) {
  const { resources } = useCatalog()
  const resourceName = resources.name(contract.resourceId)
  const state = contractState(contract, week, nowMs)
  const change = week.current ? contractChange(contract) : null
  const ownRank = contract.contribution?.rank ?? null
  const ownRowBelowTop =
    contract.contribution !== null &&
    !contract.leaderboardTop.some((row) => row.rank === contract.contribution?.rank)

  return (
    <article
      aria-label={`Contract for ${resourceName}`}
      className="grid gap-2 rounded-xl border border-slate-300/20 p-3"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base text-slate-100">{resourceName}</h3>
        <span className="text-sm text-sky-100">
          {formatCredits(contract.rewardPerUnitCredits)} per unit
        </span>
      </header>

      <div className="grid gap-1">
        <span className="text-xs text-slate-300">
          Delivered: {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)}{' '}
          units
        </span>
        <ProgressBar
          progress={contract.committedUnits / contract.demandUnits}
          colorClassName={state === 'filled' ? 'bg-emerald-400' : 'bg-sky-400'}
          label={`Progress of ${resourceName}`}
        />
        <span className="text-xs text-slate-300">{stateText(state, contract, week, nowMs)}</span>
      </div>

      <p className="text-sm text-slate-200">
        {contract.contribution === null
          ? 'You have delivered nothing to this contract.'
          : `You delivered ${formatUnits(contract.contribution.units)} units (rank #${contract.contribution.rank}).`}
      </p>

      {week.current ? (
        <div className="grid gap-0.5 text-xs text-slate-300">
          {change === null ? (
            <p>The first contract of its kind: there is no week before to compare.</p>
          ) : (
            <p>
              Reward {DIRECTION_WORDS[change.reward.direction]}{' '}
              {formatCredits(change.reward.previous)} per unit last week; demand{' '}
              {DIRECTION_WORDS[change.demand.direction]} {formatUnits(change.demand.previous)}{' '}
              units.
            </p>
          )}
          <p>
            A contract that is not filled comes back smaller and better paid, one filled early
            larger and paid less.
          </p>
        </div>
      ) : null}

      <section aria-label={`Leaderboard of ${resourceName}`} className="grid gap-1">
        {contract.leaderboardTop.length === 0 ? (
          <p className="text-xs text-slate-300">No delivery yet.</p>
        ) : (
          <ContractBoardRows rows={contract.leaderboardTop} ownRank={ownRank} />
        )}
        {ownRowBelowTop && contract.contribution !== null ? (
          <>
            <p aria-hidden="true" className="px-2 text-xs text-slate-500">
              ...
            </p>
            <ContractBoardRows
              rows={[
                {
                  rank: contract.contribution.rank,
                  displayName: null,
                  units: contract.contribution.units,
                  reachedAtMs: contract.contribution.reachedAtMs,
                },
              ]}
              ownRank={contract.contribution.rank}
            />
          </>
        ) : null}
        {contract.totalContributors > 0 ? (
          <Link to={boardPath} className="text-xs text-sky-200 underline">
            Full board ({formatUnits(contract.totalContributors)} players)
          </Link>
        ) : null}
      </section>

      {canDeliver ? (
        <Link
          to={contractDeliveryPath(contract.id)}
          className={`${stationButtonClassName} justify-self-start text-sm`}
        >
          Deliver
        </Link>
      ) : null}
    </article>
  )
}

/** The time left of an open contract, or when it was filled, or that its week is over. */
function stateText(
  state: ReturnType<typeof contractState>,
  contract: ContractView,
  week: ContractWeekView,
  nowMs: number,
): string {
  switch (state) {
    case 'open':
      return `Closes in ${formatDurationMs(weekTimeLeftMs(week, nowMs))}.`
    case 'filled':
      return contract.filledAtMs === null
        ? 'Filled: it takes no more deliveries.'
        : `Filled ${formatDayTime(contract.filledAtMs)}: it takes no more deliveries.`
    case 'closed':
      return 'Closed: the week is over.'
  }
}
