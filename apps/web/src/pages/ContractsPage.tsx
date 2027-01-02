import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ErrorState, EmptyState, LoadingState } from '../components/feedback/StateMessages'
import { stationSectionWrapperClassName } from '../components/styles'
import { useContractsFeed } from '../features/contracts/useContractsFeed'
import { useMarketFeed } from '../features/market/useMarketFeed'
import { useRefreshOnReturn } from '../features/market/useRefreshOnReturn'
import { useStation } from '../features/station/useStation'
import { useWallet } from '../features/wallet/useWallet'
import { ContractCard } from './contracts/ContractCard'
import { ReputationCounters } from './contracts/ReputationCounters'

/**
 * Route `/contracts`: the contract of the week with its delivery form, and the player's reputation.
 * The boards of past weeks are on the leaderboard page. The market feed gives the freighters.
 */
export function ContractsPage() {
  const feed = useContractsFeed(null)
  const market = useMarketFeed()
  const { refreshStationSnapshot } = useStation()
  const { refresh: refreshWallet } = useWallet()
  useRefreshOnReturn(market.snapshot?.trips ?? null, market.refresh)

  const { snapshot } = feed
  if (snapshot === null) {
    return (
      <section aria-label={t`Contracts`} className={stationSectionWrapperClassName}>
        {feed.status === 'error' ? (
          <ErrorState message={t`The contract could not be loaded.`} onRetry={feed.refresh} />
        ) : feed.status === 'loading' ? (
          <LoadingState>
            <Trans>Loading the contract...</Trans>
          </LoadingState>
        ) : (
          <EmptyState>
            <Trans>No contract this week.</Trans>
          </EmptyState>
        )}
      </section>
    )
  }

  function handleCommitted() {
    feed.refresh()
    market.refresh()
    refreshWallet()
    void refreshStationSnapshot()
  }

  return (
    <div className="grid min-h-0 content-start gap-3 overflow-y-auto pb-4">
      <h1 className="sr-only">
        <Trans>Contracts</Trans>
      </h1>
      <ReputationCounters reputation={snapshot.reputation} />
      {snapshot.contracts.length === 0 ? (
        <section aria-label={t`Contracts`} className={stationSectionWrapperClassName}>
          <EmptyState>
            <Trans>No contract this week.</Trans>
          </EmptyState>
        </section>
      ) : (
        snapshot.contracts.map((contract) => (
          <ContractCard
            key={contract.id}
            contract={contract}
            snapshot={snapshot}
            market={market.snapshot}
            onCommitted={handleCommitted}
          />
        ))
      )}
    </div>
  )
}
