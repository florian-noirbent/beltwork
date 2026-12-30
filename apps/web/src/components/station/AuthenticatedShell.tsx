import { lazy, Suspense, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { CatalogProvider } from '../../features/catalog/CatalogProvider'
import { WorldChatProvider } from '../../features/chat/WorldChatProvider'
import { useGameAudio } from '../../features/audio/useGameAudio'
import { JournalNotificationsProvider } from '../../features/journal/JournalNotificationsProvider'
import { LiveUpdatesProvider } from '../../features/liveUpdates/LiveUpdatesProvider'
import { MarketCacheProvider } from '../../features/market/MarketCacheProvider'
import { ShopProvider } from '../../features/shop/ShopProvider'
import { StationProvider } from '../../features/station/StationProvider'
import { WalletProvider } from '../../features/wallet/WalletProvider'
import { isNativeApp } from '../../native/nativeApp'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { DailyGiftPopup } from '../shop/DailyGiftPopup'
import { DealPopup } from '../shop/DealPopup'
import { PaymentPopup } from '../shop/PaymentPopup'
import { SaveAccountPopup } from '../shop/SaveAccountPopup'
import { AwaySummaryDialog } from './AwaySummaryDialog'
import { ShellStoragePanel } from '../../pages/station/panels/ShellStoragePanel'
import { StationLayout, type ShellPanelName } from './StationLayout'

/** Only in the phone apps. A browser never downloads its code. */
const StationNotifications = isNativeApp()
  ? lazy(() =>
      import('../../native/StationNotifications').then((module) => ({
        default: module.StationNotifications,
      })),
    )
  : null

/**
 * The layout route of every authenticated page: the providers, the station layout and the outlet.
 * It is a chunk of its own, so the login page does not download it.
 */
export function AuthenticatedShell() {
  useGameAudio()
  const { pathname, key: locationKey } = useLocation()
  // Tied to the location, so any navigation closes it, such as a link of the menu or of the panel.
  const [shellPanel, setShellPanel] = useState<{
    name: ShellPanelName
    locationKey: string
  } | null>(null)
  const [panelContainer, setPanelContainer] = useState<HTMLDivElement | null>(null)
  const openPanel = shellPanel?.locationKey === locationKey ? shellPanel.name : null

  return (
    <LiveUpdatesProvider>
      <StationProvider>
        <WalletProvider>
          <JournalNotificationsProvider>
            <ShopProvider>
              <WorldChatProvider>
                <PopupQueueProvider>
                  <StationLayout
                    openPanel={openPanel}
                    panelContainerRef={setPanelContainer}
                    onOpenPanel={(name) =>
                      setShellPanel(name === null ? null : { name, locationKey })
                    }
                  >
                    <CatalogProvider>
                      <MarketCacheProvider>
                        {StationNotifications === null ? null : (
                          <Suspense fallback={null}>
                            <StationNotifications />
                          </Suspense>
                        )}
                        <AwaySummaryDialog />
                        <SaveAccountPopup />
                        <DailyGiftPopup />
                        <DealPopup />
                        <PaymentPopup />
                        <ShellStoragePanel
                          key={locationKey}
                          container={panelContainer}
                          isOpen={openPanel === 'storage'}
                          onClose={() => setShellPanel(null)}
                        />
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
                </PopupQueueProvider>
              </WorldChatProvider>
            </ShopProvider>
          </JournalNotificationsProvider>
        </WalletProvider>
      </StationProvider>
    </LiveUpdatesProvider>
  )
}
