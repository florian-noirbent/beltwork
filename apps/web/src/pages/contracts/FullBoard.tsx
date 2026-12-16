import { Link } from 'react-router-dom'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { ContractView } from '../../features/contracts/contractModels'
import { useContractLeaderboard } from '../../features/contracts/useContractLeaderboard'
import { formatUnits } from '../market/marketFormat'
import {
  stationButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { ContractBoardRows } from './ContractBoardRows'

type FullBoardProps = {
  contract: ContractView
  /** The address of the week's contracts, to go back to. */
  backPath: string
}

/**
 * The full participation leaderboard of one contract, a page at a time, with the player's own row
 * marked at the rank of their contribution.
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
        <p className="text-sm text-slate-300">Loading the leaderboard...</p>
      ) : board.rows.length === 0 && board.status === 'ready' ? (
        <p className="text-sm text-slate-300">No delivery yet.</p>
      ) : (
        <>
          <p className="text-xs text-slate-300">
            {formatUnits(board.totalContributors)} players. More units rank first; equal units rank
            by the earlier delivery.
          </p>
          <ContractBoardRows rows={board.rows} ownRank={contract.contribution?.rank ?? null} />
        </>
      )}
      {board.status === 'error' ? (
        <p role="alert" className="text-sm text-rose-200">
          The leaderboard could not be loaded.
        </p>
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
