import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReputationHolder } from '../../features/contracts/contractModels'
import { getHubIconPath, getStationIconPath } from '../../features/station/iconPaths'
import { hubOperatorName } from '../market/marketPresentation'
import { formatUnits } from '../market/marketFormat'

const HOLDERS: readonly { holder: ReputationHolder; name: string; iconPath: string }[] = [
  { holder: 'mars', name: hubOperatorName('mars'), iconPath: getHubIconPath('mars') },
  { holder: 'moon', name: hubOperatorName('moon'), iconPath: getHubIconPath('moon') },
  { holder: 'belt', name: t`Belt`, iconPath: getStationIconPath() },
]

type ReputationCountersProps = {
  reputation: Readonly<Record<ReputationHolder, number>>
}

/** In points. A counter flashes when it grows. */
export function ReputationCounters({ reputation }: ReputationCountersProps) {
  return (
    <section aria-label={t`Reputation`}>
      <dl className="m-0 grid grid-cols-3 gap-2 sm:gap-3">
        {HOLDERS.map(({ holder, name, iconPath }) => (
          <div
            key={holder}
            className="bw-glass relative animate-rise-in rounded-2xl px-3 py-2.5 sm:pr-4 sm:pl-17"
          >
            <dt className="text-xs text-slate-300">
              <img
                src={iconPath}
                alt=""
                className="absolute inset-y-0 left-4 my-auto hidden size-10 object-contain sm:block"
              />
              <Trans>{name} reputation</Trans>
            </dt>
            <dd className="m-0 font-display text-base sm:text-xl font-medium text-slate-50 tabular-nums">
              <Counter points={reputation[holder]} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function Counter({ points }: { points: number }) {
  const [first] = useState(points)
  return (
    <span
      key={points}
      className={points > first ? 'inline-block animate-value-flash-up' : undefined}
    >
      {formatUnits(points)}
    </span>
  )
}
