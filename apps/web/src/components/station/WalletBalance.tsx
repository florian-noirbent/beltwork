import { Link } from 'react-router-dom'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'

/** The account page, which lists the ledger entries. */
const LEDGER_PATH = '/account'

/**
 * The player's credits in the shell header (roadmap item `P7-05`): the balance the player can
 * spend and the credits in transit, which a freighter releases when it arrives at its hub. It
 * links to the ledger on the account page. Credits pay for hub trades only, never for a building
 * (decision D8). The values come from `WalletProvider`, which reloads them with the station.
 */
export function WalletBalance() {
  const { status, wallet } = useWallet()

  let content
  if (status === 'loading') {
    content = (
      <span role="status" className="text-slate-300">
        Loading credits...
      </span>
    )
  } else if (status === 'error') {
    content = (
      <span role="alert" className="text-amber-200">
        Credits unavailable
      </span>
    )
  } else if (wallet === null) {
    content = <span className="text-slate-300">No wallet</span>
  } else {
    content = (
      <>
        <span>
          <span className="text-slate-400">Credits </span>
          <span className="font-medium text-slate-100">{formatCredits(wallet.balanceCredits)}</span>
        </span>
        <span>
          <span className="text-slate-400">In transit </span>
          <span className="font-medium text-slate-100">
            {formatCredits(wallet.inTransitCredits)}
          </span>
        </span>
      </>
    )
  }

  return (
    <section
      aria-label="Credits"
      className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-slate-300/20 bg-slate-950/70 px-4 py-2 text-xs text-slate-200"
    >
      {content}
      <Link to={LEDGER_PATH} className="ml-auto text-sky-200 underline-offset-2 hover:underline">
        Ledger
      </Link>
    </section>
  )
}
