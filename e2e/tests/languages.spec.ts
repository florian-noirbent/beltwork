import { expect, test } from '@playwright/test'

test.describe('with a browser in French', () => {
  test.use({ locale: 'fr-FR' })

  test('opens in French, and keeps the language that the visitor chooses', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL('/fr')
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/ceinture d’astéroïdes/)

    await page.getByRole('link', { name: 'English' }).click()
    await expect(page).toHaveURL('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/asteroid belt/)

    await page.goto('/help')
    await expect(page).toHaveURL('/help')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Help')
  })
})

test('a search engine reads each page in its language without a script', async ({ request }) => {
  const read = async (path: string) => (await request.get(path)).text()

  const french = await read('/fr/help')
  expect(french).toContain('<html lang="fr"')
  expect(french).toContain('<title>Aide - Beltwork</title>')
  expect(french).toMatch(/rel="canonical" href="https:\/\/[^"]*\/fr\/help"/)
  expect(french).toMatch(/hreflang="en" href="https:\/\/[^"]*\/help"/)
  expect(await read('/help')).toContain('<html lang="en"')
  expect(await read('/market')).toContain('name="robots" content="noindex"')
  expect(await read('/robots.txt')).toContain('/sitemap.xml')
  expect(await read('/sitemap.xml')).toContain('/fr/help</loc>')

  const withSlash = await request.get('/fr/', { maxRedirects: 0 })
  expect(withSlash.status()).toBe(301)
  expect(withSlash.headers().location).toBe('/fr')
})
