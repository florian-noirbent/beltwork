import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import { useWalletEntries } from '../../features/wallet/useWalletEntries'
import { ledgerEntryKindLabel, walletAccountLabel } from '../../features/wallet/walletModels'
import { stationButtonClassName } from '../styles'
import { EmptyState, ErrorState, LoadingState } from '../feedback/StateMessages'
import { SidePanelTitle } from '../SidePanel'
import { formatEntryTime, formatSignedCredits } from './ledgerFormat'

/**
 * The content of the side panel that the credits of the shell header open. The list loads its first
 * page again when the balances change, so an entry written by a freighter's arrival shows at the
 * top.
 */
export function WalletLedger() {
  const { wallet } = useWallet()
  const balancesKey =
    wallet === null ? 'none' : `${wallet.balanceCredits}:${wallet.inTransitCredits}`
  const ledger = useWalletEntries(balancesKey)

  return (
    <section aria-label={t`Wallet`} className="grid gap-3">
      <SidePanelTitle>
        <Trans>Wallet</Trans>
      </SidePanelTitle>
      <p className="text-sm text-slate-300">
        <Trans>
          Credits pay for trades at the hubs. Credits from a sale wait in transit until the
          freighter reaches the hub, then move to your wallet.
        </Trans>
      </p>
      {wallet === null ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-300">
            <Trans>Balance</Trans>
          </dt>
          <dd className="m-0 font-medium">{formatCredits(wallet.balanceCredits)}</dd>
          <dt className="text-slate-300">
            <Trans>In transit</Trans>
          </dt>
          <dd className="m-0 font-medium">{formatCredits(wallet.inTransitCredits)}</dd>
        </dl>
      )}
      <h4 className="m-0 text-sm text-sky-100">
        <Trans>Ledger</Trans>
      </h4>
      <LedgerBody ledger={ledger} />
    </section>
  )
}

function LedgerBody({ ledger }: { ledger: ReturnType<typeof useWalletEntries> }) {
  if (ledger.status === 'loading') {
    return (
      <LoadingState>
        <Trans>Loading the ledger...</Trans>
      </LoadingState>
    )
  }
  if (ledger.status === 'error') {
    return <ErrorState message={t`The ledger could not be loaded.`} onRetry={ledger.reload} />
  }
  if (ledger.status === 'no_wallet') {
    return (
      <EmptyState>
        <Trans>Your account has no wallet.</Trans>
      </EmptyState>
    )
  }
  if (ledger.entries.length === 0) {
    return (
      <EmptyState>
        <Trans>No ledger entry yet.</Trans>
      </EmptyState>
    )
  }

  return (
    <>
      <ul aria-label={t`Ledger entries`} className="bw-stagger grid gap-1 text-sm">
        {ledger.entries.map((entry) => (
          <li
            key={entry.id}
            className="grid grid-cols-[1fr_auto] gap-x-3 border-b border-slate-400/20 pb-1"
          >
            <span>
              {ledgerEntryKindLabel(entry.kind)}
              <span className="text-xs text-slate-400"> {walletAccountLabel(entry.account)}</span>
            </span>
            <span
              className={`text-right font-medium ${entry.amountCredits < 0 ? 'text-rose-200' : 'text-emerald-200'}`}
            >
              {formatSignedCredits(entry.amountCredits)}
            </span>
            <span className="col-span-2 text-xs text-slate-400">
              {formatEntryTime(entry.effectiveAtMs)}
            </span>
          </li>
        ))}
      </ul>
      {ledger.loadMoreFailed ? (
        <ErrorState message={t`The next entries could not be loaded.`} />
      ) : null}
      {ledger.hasMore ? (
        <button
          type="button"
          onClick={ledger.loadMore}
          disabled={ledger.isLoadingMore}
          className={`${stationButtonClassName} justify-self-start disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {ledger.isLoadingMore ? t`Loading...` : t`Load older entries`}
        </button>
      ) : null}
    </>
  )
}
