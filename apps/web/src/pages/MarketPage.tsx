import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CYCLER_DESTINATION,
  MARKET_CONTRACT_PARAM,
  MARKET_DESTINATION_PARAM,
} from '../features/contracts/contractLinks'
import { MARKET_HUB_PARAM } from '../features/market/hubLink'
import { hubForSale, MARKET_SELL_PARAM } from '../features/market/sellShortcut'
import { useMarketFeed } from '../features/market/useMarketFeed'
import { useStation } from '../features/station/useStation'
import { useWallet } from '../features/wallet/useWallet'
import { HubList } from './market/HubList'
import { HubMarket } from './market/HubMarket'
import { CyclerTrip } from './market/CyclerTrip'
import { TripList } from './market/TripList'
import { stationSectionWrapperClassName } from '../components/styles'
import { ErrorState, LoadingState } from '../components/feedback/StateMessages'

/**
 * Route `/market`. `?hub=<id>` selects a hub, `?destination=cycler` opens the delivery builder with
 * a line for `?contract=<id>`, and `?sell=<resourceId>` opens a sale.
 *
 * A sale without a hub writes the hub of `hubForSale` to the URL, so that it stays open when a
 * later load moves the bids.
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

  /**
   * A sale is filled once, from the prices and the Trade Dock, so it waits for the current ones and
   * does not start from those of the last visit.
   */
  const awaitsPrices = saleResourceId !== null && feed.isFromCache
  const loadedHubs = awaitsPrices ? null : (feed.snapshot?.hubs ?? null)
  /** When the URL names a sale and no hub of the market. */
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
   * The sale line is filled from the inventory, so a direct load of the address waits for the first
   * station snapshot (or its failure).
   */
  const awaitsInventory =
    saleResourceId !== null && stationStatus === null && inventoryError === null

  if (feed.snapshot === null || awaitsPrices || awaitsInventory) {
    return (
      <section aria-label="Market" className={stationSectionWrapperClassName}>
        {feed.snapshot === null && feed.status === 'error' ? (
          <ErrorState message="The market could not be loaded." onRetry={feed.refresh} />
        ) : (
          <LoadingState>Loading the market...</LoadingState>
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

  /**
   * The market's own data loads again only when the player starts a new trip, so the sent trip
   * stays on screen as it was priced.
   */
  function handleCommitted() {
    refreshWallet()
    void refreshStationSnapshot()
  }

  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto pb-4 2xl:grid-cols-[18rem_1fr]">
      {feed.isStale ? (
        <p role="status" className="text-xs text-amber-200 2xl:col-span-2">
          The market could not be refreshed: these are the last prices loaded.
        </p>
      ) : null}
      <div className="grid content-start gap-4">
        <HubList
          hubs={hubs}
          selectedHubId={selectedHub?.id ?? null}
          onSelect={(hubId) => {
            if (hubId !== selectedHub?.id) {
              setSearchParams({ [MARKET_HUB_PARAM]: hubId })
            }
          }}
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
          // The storage panel of the shell can ask for another sale while the hub stays the same.
          key={`${selectedHub.id}:${saleResourceId ?? ''}`}
          hub={selectedHub}
          tradeDock={tradeDock}
          trips={trips}
          wallet={wallet}
          saleResourceId={saleResourceId}
          onCommitted={handleCommitted}
          onNewTrip={feed.refresh}
        />
      )}
    </div>
  )
}
