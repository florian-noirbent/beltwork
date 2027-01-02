import './index.css'
import { restoreEffectsPreference } from './features/effects/motionPreference.ts'
import { forgiveSlippedClicks } from './features/input/forgivingClicks.ts'
import { activateLanguage, choosePageLanguage } from './i18n/pageLanguage.ts'
import { isNativeApp } from './native/nativeApp.ts'

restoreEffectsPreference()
forgiveSlippedClicks()

async function start() {
  const language = choosePageLanguage()
  document.documentElement.lang = language
  await activateLanguage(language)
  if (isNativeApp()) {
    void import('./native/setUpNativeApp').then(({ setUpNativeApp }) => setUpNativeApp())
  }
  const { startApp } = await import('./startApp.tsx')
  startApp(document.getElementById('root')!)
}

void start()
