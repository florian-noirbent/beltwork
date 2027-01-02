import { i18n } from '@lingui/core'
import { DEFAULT_LANGUAGE, isLanguage, preferredLanguage, type Language } from '@beltwork/contracts'
import { LANGUAGE_DETAILS, languageOfPath, localizedPath, readChosenLanguage } from './languages'

/** The language of the page, from its start to its end. */
export function pageLanguage(): Language {
  return isLanguage(i18n.locale) ? i18n.locale : DEFAULT_LANGUAGE
}

/** Before any other module of the app loads: many hold texts. */
export async function activateLanguage(language: Language): Promise<void> {
  const { messages } = await LANGUAGE_DETAILS[language].loadMessages()
  i18n.loadAndActivate({ locale: language, messages })
}

/**
 * The language in the address wins, since that is the page a link or a search result promised. On an
 * address without one, it is the player's last choice, then the first language of the browser that
 * the game has, and the address takes its prefix.
 */
export function choosePageLanguage(): Language {
  const { pathname, search, hash } = window.location
  const named = languageOfPath(pathname)
  if (named !== null) {
    return named
  }
  const language = readChosenLanguage() ?? preferredLanguage(navigator.languages)
  const path = localizedPath(language, pathname)
  if (path !== pathname) {
    window.history.replaceState(window.history.state, '', `${path}${search}${hash}`)
  }
  return language
}
