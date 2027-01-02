import { describe, expect, it } from 'vitest'
import { prerenderLanguage } from './entry'

describe('prerenderLanguage', () => {
  it('draws the public pages in French, with links to French pages', async () => {
    const { pages, locale } = await prerenderLanguage('fr')
    const page = new Map(pages.map((entry) => [entry.path, entry]))

    expect(locale).toBe('fr_FR')
    expect(page.get('/')?.address).toBe('/fr')
    expect(page.get('/')?.html).toContain('Dirigez une station commerciale')
    expect(page.get('/help')).toMatchObject({ address: '/fr/help', title: 'Aide - Beltwork' })
    expect(page.get('/help')?.html).toContain('href="/fr/contact"')
    for (const { path, title, description, html } of pages) {
      expect(title, path).toContain('Beltwork')
      expect(description.length, path).toBeGreaterThan(40)
      expect(html, path).toContain('<h1')
    }
  })
})
