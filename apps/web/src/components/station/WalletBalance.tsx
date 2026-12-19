import { Link } from 'react-router-dom'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import { useAnimatedNumber } from '../../hooks/useAnimatedNumber'
import { UiIcon } from '../icons/UiIcon'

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
        <span className="flex items-baseline gap-2">
          <UiIcon name="credits" className="size-4 self-center text-amber-300" />
          <span className="text-slate-400">Credits </span>
          <AnimatedCredits credits={wallet.balanceCredits} className="text-base text-amber-100" />
        </span>
        <span className="flex items-baseline gap-2">
          <span className="text-slate-400">In transit </span>
          <AnimatedCredits credits={wallet.inTransitCredits} className="text-slate-100" />
        </span>
      </>
    )
  }

  return (
    <section
      aria-label="Credits"
      className="bw-glass mb-2 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl px-4 py-2.5 text-xs text-slate-200"
    >
      {content}
      <Link
        to={LEDGER_PATH}
        className="ml-auto rounded-full px-2.5 py-1 text-sky-200 transition hover:bg-sky-400/10 hover:text-sky-100"
      >
        Ledger
      </Link>
    </section>
  )
}

/**
 * A credit amount that counts to each new value and flashes mint when it grows, coral when it
 * shrinks. Screen readers get the final value only.
 */
function AnimatedCredits({ credits, className }: { credits: number; className: string }) {
  const { value, direction, changeCount } = useAnimatedNumber(credits)
  const flash =
    direction === 'up'
      ? 'animate-value-flash-up'
      : direction === 'down'
        ? 'animate-value-flash-down'
        : ''
  const shown = Math.round(value)
  return (
    <span className={`bw-figure font-medium ${className}`}>
      {shown === credits ? (
        <span key={changeCount} className={`inline-block ${flash}`}>
          {formatCredits(credits)}
        </span>
      ) : (
        <>
          <span className="sr-only">{formatCredits(credits)}</span>
          <span key={changeCount} aria-hidden="true" className={`inline-block ${flash}`}>
            {formatCredits(shown)}
          </span>
        </>
      )}
    </span>
  )
}
