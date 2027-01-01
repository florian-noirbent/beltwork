import { EmptyState, ErrorState, LoadingState } from '../../components/feedback/StateMessages'
import { stationButtonClassName, stationTitleClassName } from '../../components/styles'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { ContractView } from '../../features/contracts/contractModels'
import { useContractLeaderboard } from '../../features/contracts/useContractLeaderboard'
import { formatUnits } from '../market/marketFormat'
import { ContractBoardRows } from './ContractBoardRows'

type FullBoardProps = {
  contract: ContractView
  issuer: string
  isCurrentWeek: boolean
}

/** Everyone who delivered to a contract, a page at a time. */
export function FullBoard({ contract, issuer, isCurrentWeek }: FullBoardProps) {
  const { resources } = useCatalog()
  const board = useContractLeaderboard(contract.id)
  const name = resources.name(contract.resourceId)
  const isFilled = contract.committedUnits >= contract.demandUnits

  return (
    <section aria-label={`Leaderboard of ${name}`} className="grid gap-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className={stationTitleClassName}>
          {name} for {issuer}
        </h2>
        <p className={`m-0 text-xs ${isFilled ? 'text-emerald-200' : 'text-slate-300'}`}>
          {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)} units
          {isFilled ? ' · Filled' : ''}
        </p>
      </header>
      {board.status === 'loading' ? (
        <LoadingState>Loading the leaderboard...</LoadingState>
      ) : board.rows.length === 0 && board.status === 'ready' ? (
        <EmptyState>No delivery yet.</EmptyState>
      ) : (
        <ContractBoardRows
          rows={board.rows}
          bonusPlaces={isCurrentWeek ? contract.reputationBonusPlaces : 0}
        />
      )}
      {board.status === 'error' ? (
        <ErrorState message="The leaderboard could not be loaded." />
      ) : null}
      {board.hasMore || board.status === 'error' ? (
        <button
          type="button"
          disabled={board.isLoading}
          className={`${stationButtonClassName} justify-self-start disabled:opacity-60`}
          onClick={board.loadMore}
        >
          {board.status === 'error' ? 'Retry' : board.isLoading ? 'Loading...' : 'Show more'}
        </button>
      ) : null}
    </section>
  )
}
