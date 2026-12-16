import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CYCLER_DESTINATION,
  MARKET_CONTRACT_PARAM,
  MARKET_DESTINATION_PARAM,
} from '../features/contracts/contractLinks'
import { hubForSale, MARKET_SELL_PARAM } from '../features/market/sellShortcut'
import { useMarketFeed } from '../features/market/useMarketFeed'
import { useStation } from '../features/station/useStation'
import { useWallet } from '../features/wallet/useWallet'
import { HubList } from './market/HubList'
import { HubMarket } from './market/HubMarket'
import { CyclerTrip } from './market/CyclerTrip'
import { TripList } from './market/TripList'
import { stationButtonClassName, stationSectionWrapperClassName } from './styles'

/** The query parameter that names the hub whose trip builder is open (`/market?hub=<id>`). */
export const MARKET_HUB_PARAM = 'hub'

/**
 * Route `/market`: the hubs with their distance and trip time, the commodities and price chart of
 * the selected hub with its trip builder, and the player's trips with their countdowns. With
 * `?destination=cycler` the trip goes to the week's Aldrin Cycler instead of a hub: the page shows
 * the delivery builder (`CyclerTrip`), with a line for the contract of `?contract=<id>` when the
 * URL names one, and no hub is selected; choosing a hub in the list drops both. The hub
 * comes from `?hub=<id>`, so a link can open the builder of one hub; without one, or with an id no
 * hub has, the first hub is shown. With `?sell=<resourceId>` and no hub, the page opens the hub of
 * `hubForSale` and writes it to the URL, so that the hub stays open when a later poll or the
 * player's own sale moves the bids; it waits for the station's inventory, which fills the sale
 * line. The data comes from `useMarketFeed`, which polls while the
 * page is visible.
 */
export function MarketPage() {
  const feed = useMarketFeed()
  const { refreshStationSnapshot, stationStatus, inventoryError } = useStation()
  const { refresh: refreshWallet } = useWallet()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedHubId = searchParams.get(MARKET_HUB_PARAM)
  const saleResourceId = searchParams.get(MARKET_SELL_PARAM)
  const toCycler = searchParams.get(MARKET_DESTINATION_PARAM) === CYCLER_DESTINATION
  const deliveryContractId = searchParams.get(MARKET_CONTRACT_PARAM)

  const loadedHubs = feed.snapshot?.hubs ?? null
  /** The hub the sell shortcut opens, when the URL names a sale and no hub of the market. */
  const saleHubIdToPin =
    loadedHubs === null ||
    saleResourceId === null ||
    loadedHubs.some((hub) => hub.id === requestedHubId)
      ? null
      : ((hubForSale(loadedHubs, saleResourceId) ?? loadedHubs[0])?.id ?? null)

  useEffect(() => {
    if (saleHubIdToPin !== null && saleResourceId !== null) {
      setSearchParams(
        { [MARKET_HUB_PARAM]: saleHubIdToPin, [MARKET_SELL_PARAM]: saleResourceId },
        { replace: true },
      )
    }
  }, [saleHubIdToPin, saleResourceId, setSearchParams])

  /**
   * The sell shortcut fills its sale line from the inventory when the hub opens, so on a direct
   * load of its address the page waits for the first station snapshot (or its failure).
   */
  const awaitsInventory =
    saleResourceId !== null && stationStatus === null && inventoryError === null

  if (feed.snapshot === null || awaitsInventory) {
    return (
      <section aria-label="Market" className={stationSectionWrapperClassName}>
        {feed.snapshot === null && feed.status === 'error' ? (
          <div role="alert" className="grid gap-2 text-sm text-rose-200">
            <p>The market could not be loaded.</p>
            <button
              type="button"
              className={`${stationButtonClassName} justify-self-start`}
              onClick={feed.refresh}
            >
              Retry
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-300">Loading the market...</p>
        )}
      </section>
    )
  }

  const { hubs, tradeDock, trips, wallet } = feed.snapshot
  const selectedHub = toCycler
    ? null
    : (hubs.find((hub) => hub.id === requestedHubId) ??
      (saleResourceId === null ? undefined : hubForSale(hubs, saleResourceId)) ??
      hubs[0] ??
      null)

  function handleCommitted() {
    feed.refresh()
    refreshWallet()
    void refreshStationSnapshot()
  }

  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto pb-4 lg:grid-cols-[18rem_1fr]">
      {feed.isStale ? (
        <p role="status" className="text-xs text-amber-200 lg:col-span-2">
          The market could not be refreshed: these are the last prices loaded.
        </p>
      ) : null}
      <div className="grid content-start gap-4">
        <HubList
          hubs={hubs}
          selectedHubId={selectedHub?.id ?? null}
          onSelect={(hubId) => setSearchParams({ [MARKET_HUB_PARAM]: hubId })}
        />
        <TripList trips={trips} hubs={hubs} />
      </div>
      {toCycler ? (
        <CyclerTrip
          key={deliveryContractId ?? ''}
          contractId={deliveryContractId}
          tradeDock={tradeDock}
          trips={trips}
          onCommitted={handleCommitted}
        />
      ) : selectedHub === null ? null : (
        <HubMarket
          key={selectedHub.id}
          hub={selectedHub}
          tradeDock={tradeDock}
          trips={trips}
          wallet={wallet}
          saleResourceId={saleResourceId}
          onCommitted={handleCommitted}
        />
      )}
    </div>
  )
}
