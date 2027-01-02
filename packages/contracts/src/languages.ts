/** The languages of the game, each with its texts in `locales/<language>.po`. */
export const LANGUAGES = ['en', 'fr'] as const

export type Language = (typeof LANGUAGES)[number]

/** The language of the source texts, for a player who reads none of the others. */
export const DEFAULT_LANGUAGE: Language = 'en'

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language === value)
}

/** The first of `tags` (such as `fr-CA`), in the order of the player's preference, that the game has. */
export function preferredLanguage(tags: readonly string[]): Language {
  return tags.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? DEFAULT_LANGUAGE
}

/** The entry of `locales/*.po` for a text of `gameconfig/`, which the API sends in English. */
export function gameTextId(text: string): string {
  return `game:${text}`
}
