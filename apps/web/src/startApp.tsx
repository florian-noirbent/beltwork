import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { LANGUAGE_DETAILS } from './i18n/languages'
import { pageLanguage } from './i18n/pageLanguage'

/** Loaded once the language is active, as the texts of many modules are read when they load. */
export function startApp(rootElement: HTMLElement): void {
  createRoot(rootElement).render(
    <StrictMode>
      <BrowserRouter basename={LANGUAGE_DETAILS[pageLanguage()].pathPrefix}>
        <App />
      </BrowserRouter>
    </StrictMode>,
  )
}
