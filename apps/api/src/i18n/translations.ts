import { readFileSync } from 'node:fs'
import { LANGUAGES, type Language } from '@beltwork/contracts'
import { setupI18n, type I18n } from '@lingui/core'
import { formatter } from '@lingui/format-po'
import { compileMessage } from '@lingui/message-utils/compileMessage'

/** Shared with the web app. The image of the API has a copy at the same place. */
const LOCALES_DIR = new URL('../../../../locales/', import.meta.url)

function load(language: Language): I18n {
  const content = readFileSync(new URL(`${language}.po`, LOCALES_DIR), 'utf8')
  const catalog = formatter().parse(content, {
    locale: language,
    sourceLocale: 'en',
    filename: `${language}.po`,
  })
  const messages = Object.fromEntries(
    Object.entries(catalog).flatMap(([id, { translation }]) =>
      translation ? [[id, translation]] : [],
    ),
  )
  const i18n = setupI18n()
  i18n.setMessagesCompiler(compileMessage)
  i18n.loadAndActivate({ locale: language, messages })
  return i18n
}

/** Read at the start, so that a missing or broken file stops the process there. */
const TRANSLATIONS = new Map(LANGUAGES.map((language) => [language, load(language)]))

/**
 * The texts of `locales/<language>.po`. Write a text as `i18n._({ id: 'email…', message })`, so that
 * `npm run i18n:extract` finds it: the macros of the web app need its build.
 */
export function translations(language: Language): I18n {
  const i18n = TRANSLATIONS.get(language)
  if (i18n === undefined) {
    throw new Error(`no texts in ${language}`)
  }
  return i18n
}
