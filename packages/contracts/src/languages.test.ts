import { describe, expect, it } from 'vitest'
import { preferredLanguage } from './languages.js'

describe('preferredLanguage', () => {
  it.each([
    [['fr-FR', 'fr', 'en-US'], 'fr'],
    [['fr-CA'], 'fr'],
    [['FR'], 'fr'],
    [['en-GB', 'fr'], 'en'],
    [['de-DE', 'fr', 'en'], 'fr'],
    [['de'], 'en'],
    [[''], 'en'],
    [[], 'en'],
  ])('of %j is %s', (tags, language) => {
    expect(preferredLanguage(tags)).toBe(language)
  })
})
