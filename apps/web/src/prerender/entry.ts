import { isLanguage } from '@beltwork/contracts'
import { LANGUAGE_DETAILS, localizedPath } from '../i18n/languages'
import { activateLanguage } from '../i18n/pageLanguage'
import type { PrerenderedLanguage } from './prerenderedLanguage'

/**
 * For `build/prerender.ts`, which runs it in a process for each language: many modules read their
 * texts when they load, so the language comes first.
 */
export async function prerenderLanguage(language: string): Promise<PrerenderedLanguage> {
  if (!isLanguage(language)) {
    throw new Error(`the game has no texts in "${language}"`)
  }
  await activateLanguage(language)
  const { renderPages } = await import('./pages')
  return {
    language,
    locale: LANGUAGE_DETAILS[language].locale.replace('-', '_'),
    pages: renderPages(LANGUAGE_DETAILS[language].pathPrefix).map((page) => ({
      ...page,
      address: localizedPath(language, page.path),
    })),
  }
}
