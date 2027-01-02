import { LANGUAGE_DETAILS } from './languages'
import { pageLanguage } from './pageLanguage'

/** `1,234.5` in English and `1 234,5` in French. */
export function numberFormat(options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  return new Intl.NumberFormat(LANGUAGE_DETAILS[pageLanguage()].locale, options)
}

/**
 * The browser's own variant of the page's language, such as `en-GB` for its order of day and month
 * and its clock, else the usual one.
 */
export function dateLocale(): string {
  const language = pageLanguage()
  return (
    navigator.languages.find((tag) => tag.toLowerCase().split('-')[0] === language) ??
    LANGUAGE_DETAILS[language].locale
  )
}

/** `5.6%` in English and `5,6 %` in French, for 0.056. */
export function formatPercent(share: number, maximumFractionDigits: number): string {
  return numberFormat({ style: 'percent', maximumFractionDigits }).format(share)
}
