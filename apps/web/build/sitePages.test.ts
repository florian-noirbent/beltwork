import { describe, expect, it } from 'vitest'
import type { PrerenderedLanguage } from '../src/prerender/prerenderedLanguage'
import { appPage, fileOf, publicPage, robots, sitemap, type SiteBuild } from './sitePages'

const site: SiteBuild = {
  origin: 'https://game.example',
  template: `<!doctype html>
<html lang="en">
  <head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
    <title>Beltwork</title>
    <meta
      name="description"
      content="Of the template"
    />
    <meta property="og:title" content="Beltwork" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`,
  preloads: { en: ['assets/en.js'], fr: ['assets/fr.js'] },
  shareImage: '/img/share.jpg',
}

function language(code: string, locale: string, prefix: string): PrerenderedLanguage {
  const page = (path: string, canonicalPath = path) => ({
    path,
    canonicalPath,
    address: path === '/' ? prefix || '/' : `${prefix}${path}`,
    title: `${code} "title" of ${path}`,
    description: `${code} <description>`,
    html: '<main style="color:red"><img src="/a.webp"><p>$& text</p></main>',
  })
  return { language: code, locale, pages: [page('/'), page('/about', '/'), page('/help')] }
}

const english = language('en', 'en_US', '')
const french = language('fr', 'fr_FR', '/fr')
const languages = [english, french]

function pageOf(from: PrerenderedLanguage, path: string): Document {
  const page = from.pages.find((candidate) => candidate.path === path)!
  return new DOMParser().parseFromString(publicPage(site, languages, from, page), 'text/html')
}

const content = (page: Document, selector: string) =>
  page.querySelector(selector)?.getAttribute('content')

const href = (page: Document, selector: string) =>
  page.querySelector(selector)?.getAttribute('href')

describe('publicPage', () => {
  it('has its language, title, description and text', () => {
    const page = pageOf(french, '/help')

    expect(page.documentElement.lang).toBe('fr')
    expect(page.querySelectorAll('title')).toHaveLength(1)
    expect(page.title).toBe('fr "title" of /help')
    expect(page.querySelectorAll('meta[name="description"]')).toHaveLength(1)
    expect(content(page, 'meta[name="description"]')).toBe('fr <description>')
    expect(page.querySelector('#root > [data-prerendered] p')?.textContent).toBe('$& text')
    expect(page.querySelector('meta[name="robots"]')).toBeNull()
  })

  it('names itself and the same page in every language', () => {
    const page = pageOf(french, '/help')

    expect(href(page, 'link[rel="canonical"]')).toBe('https://game.example/fr/help')
    expect(href(page, 'link[hreflang="en"]')).toBe('https://game.example/help')
    expect(href(page, 'link[hreflang="fr"]')).toBe('https://game.example/fr/help')
    expect(href(page, 'link[hreflang="x-default"]')).toBe('https://game.example/help')
  })

  it('names the landing page for the page about the game, which is the same', () => {
    const page = pageOf(french, '/about')

    expect(href(page, 'link[rel="canonical"]')).toBe('https://game.example/fr')
    expect(href(page, 'link[hreflang="en"]')).toBe('https://game.example/')
  })

  it('has what a shared link shows', () => {
    const page = pageOf(french, '/')

    expect(page.querySelectorAll('meta[property="og:title"]')).toHaveLength(1)
    expect(content(page, 'meta[property="og:title"]')).toBe('fr "title" of /')
    expect(content(page, 'meta[property="og:locale"]')).toBe('fr_FR')
    expect(content(page, 'meta[property="og:locale:alternate"]')).toBe('en_US')
    expect(content(page, 'meta[property="og:image"]')).toBe('https://game.example/img/share.jpg')
  })

  it('describes the game on the landing page only', () => {
    const data = pageOf(french, '/').querySelector('script[type="application/ld+json"]')

    expect(JSON.parse(data?.textContent ?? '')).toMatchObject({
      name: 'Beltwork',
      inLanguage: 'fr',
      url: 'https://game.example/fr',
      description: 'fr <description>',
    })
    expect(pageOf(french, '/help').querySelector('script[type="application/ld+json"]')).toBeNull()
  })

  it('has nothing the content security policy refuses, and downloads no hidden picture', () => {
    const page = pageOf(english, '/')

    expect(page.querySelector('[style]')).toBeNull()
    expect(page.querySelector('img')?.getAttribute('loading')).toBe('lazy')
  })

  it('asks for the texts of its language early', () => {
    expect(href(pageOf(french, '/help'), 'link[rel="modulepreload"]')).toBe('/assets/fr.js')
  })
})

describe('the other files', () => {
  it('keeps the pages of the game out of search engines', () => {
    expect(appPage(site)).toContain('<meta name="robots" content="noindex">')
  })

  it('lists each page once per language in the sitemap', () => {
    const urls = [...sitemap(languages, site).matchAll(/<loc>(.*)<\/loc>/g)].map(([, url]) => url)

    expect(urls).toEqual([
      'https://game.example/',
      'https://game.example/help',
      'https://game.example/fr',
      'https://game.example/fr/help',
    ])
  })

  it('names the sitemap to robots and keeps them from the links of emails', () => {
    expect(robots(languages, site)).toBe(`User-agent: *
Disallow: /reset-password
Disallow: /chat-report
Disallow: /fr/reset-password
Disallow: /fr/chat-report

Sitemap: https://game.example/sitemap.xml
`)
  })

  it('has a file for each address', () => {
    expect(['/', '/help', '/fr', '/fr/legal/terms'].map(fileOf)).toEqual([
      'index.html',
      'help.html',
      'fr.html',
      'fr/legal/terms.html',
    ])
  })
})
