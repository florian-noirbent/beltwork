import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { MarketHub, MarketTradeDock, MarketTrip } from '../../features/market/marketModels'
import { SidePanel, SidePanelTitle } from '../../components/SidePanel'
import {
  stationFieldClassName,
  stationLabelClassName,
  stationSectionWrapperClassName,
} from '../../components/styles'
import { EmptyState, LoadingState } from '../../components/feedback/StateMessages'
import { TripRows } from './TripList'

type FreighterBoardProps = {
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  hubs: readonly MarketHub[]
  tradeDock: MarketTradeDock | null
  tolerancePermille: number
  onToleranceChange: (tolerancePermille: number) => void
}

const headerButtonClassName =
  'shrink-0 cursor-pointer rounded-lg border border-slate-300/15 bg-slate-800/50 px-2.5 py-1 text-xs text-slate-200 transition hover:border-slate-300/20 hover:bg-slate-700/70'

/**
 * The top of the market page: the trips under way. The past trips and the settings of the market
 * open in a side panel each.
 */
export function FreighterBoard({
  trips,
  hubs,
  tradeDock,
  tolerancePermille,
  onToleranceChange,
}: FreighterBoardProps) {
  const [openPanel, setOpenPanel] = useState<'past-trips' | 'settings' | null>(null)
  const closePanel = () => setOpenPanel(null)
  const activeTrips = (trips ?? []).filter((trip) => trip.phase !== 'completed')
  const pastTrips = (trips ?? []).filter((trip) => trip.phase === 'completed')

  return (
    <>
      <section aria-label="Freighters" className={stationSectionWrapperClassName}>
        <div className="flex items-center gap-2">
          <h2 className="m-0 mr-auto font-display text-lg font-medium tracking-tight text-slate-50">
            Freighters
            {trips === null || tradeDock === null ? null : (
              <span className="ml-2 font-sans text-xs font-normal tracking-normal text-slate-300">
                {activeTrips.length} of {tradeDock.maxActiveFreighters} away
              </span>
            )}
          </h2>
          <button
            type="button"
            aria-haspopup="dialog"
            className={headerButtonClassName}
            onClick={() => setOpenPanel('past-trips')}
          >
            Past trips
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            className={headerButtonClassName}
            onClick={() => setOpenPanel('settings')}
          >
            Settings
          </button>
        </div>
        {trips === null ? (
          <LoadingState>Loading the trips...</LoadingState>
        ) : activeTrips.length === 0 ? (
          <EmptyState>No freighter is on a trip.</EmptyState>
        ) : (
          <TripRows
            trips={activeTrips}
            hubs={hubs}
            className="grid items-start gap-x-8 gap-y-3 md:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]"
          />
        )}
      </section>

      {/* Outside the page, so that a panel stands over the header and the chat bar too. */}
      {createPortal(
        <>
          <SidePanel
            side="left"
            isOpen={openPanel === 'past-trips'}
            label="Past trips"
            onClose={closePanel}
          >
            <SidePanelTitle>Past trips</SidePanelTitle>
            {trips === null ? (
              <LoadingState>Loading the trips...</LoadingState>
            ) : pastTrips.length === 0 ? (
              <EmptyState>No freighter has come home yet.</EmptyState>
            ) : (
              <TripRows trips={pastTrips} hubs={hubs} />
            )}
          </SidePanel>
          <SidePanel
            side="left"
            isOpen={openPanel === 'settings'}
            label="Market settings"
            onClose={closePanel}
          >
            <SidePanelTitle>Market settings</SidePanelTitle>
            <label className="grid justify-items-start gap-1">
              <span className={stationLabelClassName}>Price tolerance (%)</span>
              <input
                type="number"
                min={0}
                max={99.9}
                step={0.1}
                value={tolerancePermille / 10}
                aria-describedby="price-tolerance-hint"
                onChange={(event) => onToleranceChange(Number(event.target.value) * 10)}
                className={`${stationFieldClassName} w-28`}
              />
            </label>
            <p id="price-tolerance-hint" className="m-0 text-xs text-slate-300">
              A trip leaves at once while its price is at most this much worse than shown. If the
              price has moved further, you are asked first.
            </p>
          </SidePanel>
        </>,
        document.body,
      )}
    </>
  )
}
