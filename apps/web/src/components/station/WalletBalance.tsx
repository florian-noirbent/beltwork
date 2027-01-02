import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import { useAnimatedNumber } from '../../hooks/useAnimatedNumber'
import { UiIcon } from '../icons/UiIcon'

/** One line on a phone in portrait, two short ones beside the gauges from 35rem up. */
const balancesClassName =
  'flex min-w-0 flex-wrap items-baseline gap-x-4 min-[35rem]:flex-col min-[35rem]:leading-tight'

/**
 * Credits pay for hub trades only, never for a building. The values come from `WalletProvider`,
 * which reloads them with the station. Pressing them opens the ledger behind them.
 */
export function WalletBalance({ onOpenLedger }: { onOpenLedger: () => void }) {
  const { status, wallet } = useWallet()

  let content
  if (status === 'loading') {
    content = (
      <span role="status" className="text-slate-300">
        <Trans>Loading credits...</Trans>
      </span>
    )
  } else if (status === 'error') {
    content = (
      <span role="alert" className="text-amber-200">
        <Trans>Credits unavailable</Trans>
      </span>
    )
  } else if (wallet === null) {
    content = (
      <span className="text-slate-300">
        <Trans>No wallet</Trans>
      </span>
    )
  } else {
    content = (
      <button
        type="button"
        aria-haspopup="dialog"
        title={t`Open the wallet ledger`}
        onClick={onOpenLedger}
        className={`${balancesClassName} -mx-1.5 -my-0.5 cursor-pointer rounded-lg px-1.5 py-0.5 text-left transition hover:bg-slate-700/40`}
      >
        <span className="flex items-baseline gap-1.5">
          <span data-effect-target="credits" className="self-center">
            <UiIcon name="credits" className="size-4 text-amber-300" />
          </span>
          <span className="text-slate-400 max-lg:sr-only">
            <Trans>Credits</Trans>{' '}
          </span>
          <AnimatedCredits
            credits={wallet.balanceCredits}
            className="text-base leading-tight text-amber-100"
          />
        </span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-slate-400">
            <Trans>In transit</Trans>{' '}
          </span>
          <AnimatedCredits credits={wallet.inTransitCredits} className="text-slate-100" />
        </span>
      </button>
    )
  }

  return (
    <section
      aria-label={t`Credits`}
      className={`${balancesClassName} flex-1 text-xs whitespace-nowrap text-slate-200 min-[35rem]:flex-none`}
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
