import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { formatCredits } from '../../features/wallet/creditsFormat'

type TripSummaryProps = {
  /** Negative for a trip that costs credits, after the commission of its sales. */
  netCredits: number
  /** `null` while the wallet loads. */
  balanceCredits: number | null
  /** The net credits before the price moved. */
  previousNetCredits?: number
}

function netLabel(netCredits: number): string {
  return netCredits < 0 ? t`Trip cost` : t`Trip income`
}

/** What the trip costs or brings in, and what the wallet then holds. */
export function TripSummary({ netCredits, balanceCredits, previousNetCredits }: TripSummaryProps) {
  const balanceAfter = balanceCredits === null ? null : balanceCredits + netCredits
  return (
    <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2">
      <div>
        <dt className="text-xs text-slate-400">{netLabel(netCredits)}</dt>
        <dd className="m-0 text-base font-medium text-slate-50">
          {formatCredits(Math.abs(netCredits))}
          {previousNetCredits === undefined ? null : (
            <span className="text-xs font-normal text-amber-200">
              {' '}
              <Trans>was {formatCredits(Math.abs(previousNetCredits))}</Trans>
            </span>
          )}
        </dd>
      </div>
      {balanceAfter === null ? null : (
        <div>
          {/* The wallet pays at the launch, and is paid when the freighter arrives. */}
          <dt className="text-xs text-slate-400">
            {netCredits < 0 ? t`Balance after` : t`Balance on arrival`}
          </dt>
          <dd
            className={`m-0 text-base font-medium ${balanceAfter < 0 ? 'text-rose-200' : 'text-amber-100'}`}
          >
            {formatCredits(balanceAfter)}
          </dd>
        </div>
      )}
    </dl>
  )
}
