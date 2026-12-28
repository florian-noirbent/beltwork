import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import { useAnimatedNumber } from '../../hooks/useAnimatedNumber'
import { UiIcon } from '../icons/UiIcon'

/**
 * Credits pay for hub trades only, never for a building. The values come from `WalletProvider`,
 * which reloads them with the station. The account page lists the ledger behind them.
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
        <span className="flex items-baseline gap-1.5">
          <UiIcon name="credits" className="size-4 self-center text-amber-300" />
          <span className="text-slate-400 max-lg:sr-only">Credits </span>
          <AnimatedCredits
            credits={wallet.balanceCredits}
            className="text-base leading-tight text-amber-100"
          />
        </span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-slate-400">In transit </span>
          <AnimatedCredits credits={wallet.inTransitCredits} className="text-slate-100" />
        </span>
      </>
    )
  }

  return (
    <section
      aria-label="Credits"
      className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 text-xs whitespace-nowrap text-slate-200 min-[35rem]:flex-none min-[35rem]:flex-col min-[35rem]:leading-tight"
    >
      {content}
    </section>
  )
}

/**
 * Counts to each new value and flashes when it changes. Screen readers get the final value only.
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
