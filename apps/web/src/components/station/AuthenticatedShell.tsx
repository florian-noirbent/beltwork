import { Outlet, useLocation } from 'react-router-dom'
import { CatalogProvider } from '../../features/catalog/CatalogProvider'
import { JournalNotificationsProvider } from '../../features/journal/JournalNotificationsProvider'
import { LiveUpdatesProvider } from '../../features/liveUpdates/LiveUpdatesProvider'
import { MarketCacheProvider } from '../../features/market/MarketCacheProvider'
import { StationProvider } from '../../features/station/StationProvider'
import { WalletProvider } from '../../features/wallet/WalletProvider'
import { AwaySummaryDialog } from './AwaySummaryDialog'
import { StationLayout } from './StationLayout'

/**
 * The layout route of every authenticated page: the providers, the station layout and the outlet.
 * It is a chunk of its own, so the login page does not download it.
 */
export function AuthenticatedShell() {
  const { pathname } = useLocation()

  return (
    <LiveUpdatesProvider>
      <StationProvider>
        <WalletProvider>
          <JournalNotificationsProvider>
            <StationLayout>
              <CatalogProvider>
                <MarketCacheProvider>
                  <AwaySummaryDialog />
                  {/* Keyed by the page (the first segment of the path), so a new page fades in while
                    moves inside one page, such as between station slots, keep it mounted. */}
                  <div
                    key={pathname.split('/')[1]}
                    className="min-w-0 min-h-0 flex-1 flex flex-col animate-fade-in"
                  >
                    <Outlet />
                  </div>
                </MarketCacheProvider>
              </CatalogProvider>
            </StationLayout>
          </JournalNotificationsProvider>
        </WalletProvider>
      </StationProvider>
    </LiveUpdatesProvider>
  )
}
