import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { MarketHub } from '../../features/market/marketModels'
import { formatDurationMs } from './marketFormat'
import { hubOperatorName } from './marketPresentation'
import { EmptyState } from '../../components/feedback/StateMessages'

type HubListProps = {
  hubs: readonly MarketHub[]
  selectedHubId: string | null
  onSelect: (hubId: string) => void
}

/** The hubs side by side, like tabs over the market of the selected one. */
export function HubList({ hubs, selectedHubId, onSelect }: HubListProps) {
  return (
    <section aria-label={t`Hubs`}>
      {hubs.length === 0 ? (
        <EmptyState>
          <Trans>No hub is open for trade.</Trans>
        </EmptyState>
      ) : (
        <ul className="bw-stagger grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
          {hubs.map((hub) => {
            const isSelected = hub.id === selectedHubId
            return (
              <li key={hub.id} className="grid">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  data-guide="hub"
                  onClick={() => onSelect(hub.id)}
                  className={`rounded-lg border px-3 py-2 text-left text-sm transition ${isSelected ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/14 bg-slate-900/60 text-slate-200 hover:bg-slate-700/35'}`}
                >
                  <span className="block font-medium">{hub.name}</span>
                  <span className="block text-xs text-slate-300">
                    {hubOperatorName(hub.operator)}
                    {hub.legDurationMs === null
                      ? null
                      : ` · ${t`${formatDurationMs(hub.legDurationMs)} each way`}`}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
