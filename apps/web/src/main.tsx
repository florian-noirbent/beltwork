import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { restoreEffectsPreference } from './features/effects/motionPreference.ts'
import { forgiveSlippedClicks } from './features/input/forgivingClicks.ts'
import { isNativeApp } from './native/nativeApp.ts'

restoreEffectsPreference()
forgiveSlippedClicks()

if (isNativeApp()) {
  void import('./native/setUpNativeApp').then(({ setUpNativeApp }) => setUpNativeApp())
}

const rootElement = document.getElementById('root')

createRoot(rootElement!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
