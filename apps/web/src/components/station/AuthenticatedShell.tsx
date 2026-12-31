import { lazy, Suspense, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { CatalogProvider } from '../../features/catalog/CatalogProvider'
import { WorldChatProvider } from '../../features/chat/WorldChatProvider'
import { useGameAudio } from '../../features/audio/useGameAudio'
import { JournalNotificationsProvider } from '../../features/journal/JournalNotificationsProvider'
import { LiveUpdatesProvider } from '../../features/liveUpdates/LiveUpdatesProvider'
import { MarketCacheProvider } from '../../features/market/MarketCacheProvider'
import { usePresence } from '../../features/presence/usePresence'
import { ShopProvider } from '../../features/shop/ShopProvider'
import { StationProvider } from '../../features/station/StationProvider'
import { WalletProvider } from '../../features/wallet/WalletProvider'
import { isNativeApp } from '../../native/nativeApp'
import { EffectsLayer } from '../effects/EffectsLayer'
import { HudFeedback } from '../effects/HudFeedback'
import { RewardCards } from '../effects/RewardCards'
import { StationGuideProvider } from '../../features/objectives/StationGuideProvider'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { DailyGiftPopup } from '../shop/DailyGiftPopup'
import { DealPopup } from '../shop/DealPopup'
import { PaymentPopup } from '../shop/PaymentPopup'
import { PurchaseCelebration } from '../shop/PurchaseCelebration'
import { SaveAccountPopup } from '../shop/SaveAccountPopup'
import { AwaySummaryDialog } from './AwaySummaryDialog'
import { ShellStoragePanel } from '../../pages/station/panels/ShellStoragePanel'
import { GuideRing } from './GuideRing'
import { MilestoneScenes } from './MilestoneScenes'
import { TierScene } from './TierScene'
import { PageTransition } from './PageTransition'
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
  usePresence()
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
                <EffectsLayer />
                <PopupQueueProvider>
                  <StationGuideProvider>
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
                          <HudFeedback />
                          <GuideRing />
                          <RewardCards />
                          <AwaySummaryDialog />
                          <MilestoneScenes />
                          <TierScene />
                          <SaveAccountPopup />
                          <DailyGiftPopup />
                          <DealPopup />
                          <PaymentPopup />
                          <PurchaseCelebration />
                          <ShellStoragePanel
                            key={locationKey}
                            container={panelContainer}
                            isOpen={openPanel === 'storage'}
                            onClose={() => setShellPanel(null)}
                          />
                          <PageTransition page={pathname.split('/')[1] ?? ''}>
                            <Outlet />
                          </PageTransition>
                        </MarketCacheProvider>
                      </CatalogProvider>
                    </StationLayout>
                  </StationGuideProvider>
                </PopupQueueProvider>
              </WorldChatProvider>
            </ShopProvider>
          </JournalNotificationsProvider>
        </WalletProvider>
      </StationProvider>
    </LiveUpdatesProvider>
  )
}
