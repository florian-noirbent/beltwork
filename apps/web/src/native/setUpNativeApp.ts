import { App } from '@capacitor/app'
import { SplashScreen } from '@capacitor/splash-screen'
import { clearNotifications } from './phoneNotifications'
import { startVibrations } from './vibrations'

/** Escape closes the dialog on top (`useDialogFocus`). */
function closeOpenDialog(): boolean {
  const dialogs = document.querySelectorAll<HTMLElement>('[aria-modal="true"]')
  if (dialogs.length === 0) {
    return false
  }
  const focused = document.activeElement
  const target =
    focused !== null && focused.closest('[aria-modal="true"]') !== null ? focused : document.body
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  )
  return true
}

/**
 * The back button and gesture of Android: it closes the dialog on top, else goes to the page before,
 * else leaves the game open in the background.
 */
export function goBack(canGoBack: boolean): void {
  if (closeOpenDialog()) {
    return
  }
  if (canGoBack) {
    window.history.back()
  } else {
    void App.minimizeApp()
  }
}

export function setUpNativeApp(): void {
  startVibrations()
  void App.addListener('backButton', ({ canGoBack }) => goBack(canGoBack))
  // With or without a session, since it may have ended while the app was closed.
  void clearNotifications()
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      void clearNotifications()
    }
  })
}

export function hideSplashScreen(): void {
  void SplashScreen.hide()
}
