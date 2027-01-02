import type { Messages } from '@lingui/core'
import { isLanguage, LANGUAGES, type Language } from '@beltwork/contracts'

type LanguageDetails = {
  /** As its readers call it. */
  name: string
  /** What the address of each page starts with, so that each language has its own for search engines. */
  pathPrefix: string
  /** For numbers, and for dates when the browser asks for no variant of the language. */
  locale: string
  loadMessages: () => Promise<{ messages: Messages }>
}

/** To add a language, add it to `LANGUAGES` of the contracts, here, and as `locales/<language>.po`. */
export const LANGUAGE_DETAILS: Readonly<Record<Language, LanguageDetails>> = {
  en: {
    name: 'English',
    pathPrefix: '',
    locale: 'en-US',
    loadMessages: () => import('../../../../locales/en.po'),
  },
  fr: {
    name: 'Français',
    pathPrefix: '/fr',
    locale: 'fr-FR',
    loadMessages: () => import('../../../../locales/fr.po'),
  },
}

/** The language that `pathname` names with its prefix, if any. */
export function languageOfPath(pathname: string): Language | null {
  return (
    LANGUAGES.find((language) => {
      const { pathPrefix } = LANGUAGE_DETAILS[language]
      return pathPrefix !== '' && (pathname === pathPrefix || pathname.startsWith(`${pathPrefix}/`))
    }) ?? null
  )
}

/** `path` is the one of the router, such as `/help`. */
export function localizedPath(language: Language, path: string): string {
  const { pathPrefix } = LANGUAGE_DETAILS[language]
  return path === '/' ? pathPrefix || '/' : `${pathPrefix}${path}`
}

const STORAGE_KEY = 'beltwork.language'

export function readChosenLanguage(): Language | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return isLanguage(stored) ? stored : null
  } catch {
    return null
  }
}

/** For a browser that blocks the storage, the address still keeps the language until the next visit. */
export function rememberChosenLanguage(language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, language)
  } catch {
    // Nothing to do: see above.
  }
}
