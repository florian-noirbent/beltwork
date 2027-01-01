import { useState } from 'react'
import type { ReputationOperator } from '../../features/contracts/contractModels'
import { getHubIconPath } from '../../features/station/iconPaths'
import { hubOperatorName } from '../market/marketPresentation'
import { formatUnits } from '../market/marketFormat'

const OPERATORS: readonly ReputationOperator[] = ['mars', 'moon']

type ReputationCountersProps = {
  reputation: Readonly<Record<ReputationOperator, number>>
}

/** In points. A counter flashes when a delivery makes it grow. */
export function ReputationCounters({ reputation }: ReputationCountersProps) {
  return (
    <section aria-label="Reputation">
      <dl className="m-0 grid grid-cols-2 gap-3">
        {OPERATORS.map((operator) => (
          <div
            key={operator}
            className="bw-glass relative animate-rise-in rounded-2xl py-2.5 pr-4 pl-17"
          >
            <dt className="text-xs text-slate-300">
              <img
                src={getHubIconPath(operator)}
                alt=""
                className="absolute inset-y-0 left-4 my-auto size-10 object-contain"
              />
              {hubOperatorName(operator)} reputation
            </dt>
            <dd className="m-0 font-display text-xl font-medium text-slate-50 tabular-nums">
              <Counter points={reputation[operator]} />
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
