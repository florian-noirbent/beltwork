import type { MarketHub } from '../../features/market/marketModels'
import { stationSectionTitleClassName, stationSectionWrapperClassName } from '../styles'
import { formatDurationMs, formatUnits } from './marketFormat'
import { hubOperatorName } from './marketPresentation'
import { EmptyState } from '../../components/feedback/StateMessages'

type HubListProps = {
  hubs: readonly MarketHub[]
  selectedHubId: string | null
  onSelect: (hubId: string) => void
}

/**
 * The hubs of the market, each with its operator, its distance from the station and the time of
 * one leg of a trip there. The selected hub is pressed.
 */
export function HubList({ hubs, selectedHubId, onSelect }: HubListProps) {
  return (
    <section aria-label="Hubs" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Hubs</h2>
      {hubs.length === 0 ? (
        <EmptyState>No hub is open for trade.</EmptyState>
      ) : (
        <ul className="grid gap-2">
          {hubs.map((hub) => {
            const isSelected = hub.id === selectedHubId
            return (
              <li key={hub.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(hub.id)}
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${isSelected ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/14 text-slate-200 hover:bg-slate-700/35'}`}
                >
                  <span className="block font-medium">{hub.name}</span>
                  <span className="block text-xs text-slate-300">
                    {hubOperatorName(hub.operator)} operator
                    {hub.distanceUnits === null
                      ? ''
                      : ` · ${formatUnits(hub.distanceUnits)} units away`}
                    {hub.legDurationMs === null
                      ? ''
                      : ` · ${formatDurationMs(hub.legDurationMs)} each way`}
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
