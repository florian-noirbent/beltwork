import { Link } from 'react-router-dom'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { ContractView } from '../../features/contracts/contractModels'
import { useContractLeaderboard } from '../../features/contracts/useContractLeaderboard'
import {
  stationButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { ContractBoardRows } from './ContractBoardRows'
import { formatPlayers } from './contractFormat'
import { EmptyState, ErrorState, LoadingState } from '../../components/feedback/StateMessages'

type FullBoardProps = {
  contract: ContractView
  /** The address of the week's contracts, to go back to. */
  backPath: string
}

/**
 * The full participation leaderboard of one contract, a page at a time, with the player's own row
 * marked, as the API marks it on each page.
 */
export function FullBoard({ contract, backPath }: FullBoardProps) {
  const { resources } = useCatalog()
  const board = useContractLeaderboard(contract.id)
  const resourceName = resources.name(contract.resourceId)

  return (
    <section
      aria-label={`Full leaderboard of ${resourceName}`}
      className={stationSectionWrapperClassName}
    >
      <h2 className={stationSectionTitleClassName}>Leaderboard: {resourceName}</h2>
      <Link to={backPath} className="justify-self-start text-sm text-sky-200 underline">
        Back to the contracts
      </Link>
      {board.status === 'loading' ? (
        <LoadingState>Loading the leaderboard...</LoadingState>
      ) : board.rows.length === 0 && board.status === 'ready' ? (
        <EmptyState>No delivery yet.</EmptyState>
      ) : (
        <>
          <p className="text-xs text-slate-300">
            {formatPlayers(board.totalContributors)}. More units rank first; equal units rank by the
            earlier delivery.
          </p>
          <ContractBoardRows rows={board.rows} />
        </>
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
