import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import { useWalletEntries } from '../../features/wallet/useWalletEntries'
import { ledgerEntryKindLabel, walletAccountLabel } from '../../features/wallet/walletModels'
import {
  stationButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { formatEntryTime, formatSignedCredits } from './ledgerFormat'

/**
 * The wallet section of the account page (roadmap item `P7-05`): the balances and the ledger
 * entries of the player's wallet and transit accounts, newest first, a page at a time. The list
 * loads its first page again when the balances change, so an entry written by a freighter's
 * arrival shows at the top.
 */
export function WalletLedger() {
  const { wallet } = useWallet()
  const balancesKey =
    wallet === null ? 'none' : `${wallet.balanceCredits}:${wallet.inTransitCredits}`
  const ledger = useWalletEntries(balancesKey)

  return (
    <section aria-label="Wallet" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Wallet</h2>
      <p className="text-sm text-slate-300">
        Credits pay for trades at the hubs. Credits from a sale wait in transit until the freighter
        reaches the hub, then move to your wallet.
      </p>
      {wallet === null ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-300">Balance</dt>
          <dd className="m-0 font-medium">{formatCredits(wallet.balanceCredits)}</dd>
          <dt className="text-slate-300">In transit</dt>
          <dd className="m-0 font-medium">{formatCredits(wallet.inTransitCredits)}</dd>
        </dl>
      )}
      <h3 className="mt-2 text-sm text-sky-100">Ledger</h3>
      <LedgerBody ledger={ledger} />
    </section>
  )
}

/** The states of the ledger list and its entries. */
function LedgerBody({ ledger }: { ledger: ReturnType<typeof useWalletEntries> }) {
  if (ledger.status === 'loading') {
    return <p className="text-sm text-slate-300">Loading the ledger...</p>
  }
  if (ledger.status === 'error') {
    return (
      <div role="alert" className="grid gap-2 text-sm text-rose-200">
        <p className="m-0">The ledger could not be loaded.</p>
        <button
          type="button"
          onClick={ledger.reload}
          className={`${stationButtonClassName} justify-self-start`}
        >
          Retry
        </button>
      </div>
    )
  }
  if (ledger.status === 'no_wallet') {
    return <p className="text-sm text-slate-300">Your account has no wallet.</p>
  }
  if (ledger.entries.length === 0) {
    return <p className="text-sm text-slate-300">No ledger entry yet.</p>
  }

  return (
    <>
      <ul aria-label="Ledger entries" className="grid gap-1 text-sm">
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
        <p role="alert" className="text-sm text-rose-200">
          The next entries could not be loaded.
        </p>
      ) : null}
      {ledger.hasMore ? (
        <button
          type="button"
          onClick={ledger.loadMore}
          disabled={ledger.isLoadingMore}
          className={`${stationButtonClassName} justify-self-start disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {ledger.isLoadingMore ? 'Loading...' : 'Load older entries'}
        </button>
      ) : null}
    </>
  )
}
