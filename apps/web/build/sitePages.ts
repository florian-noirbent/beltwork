import type { PrerenderedLanguage } from '../src/prerender/prerenderedLanguage'

/** What the pages of every language share. */
export type SiteBuild = {
  /** Such as `https://beltwork.nofl.uk`, without a slash at its end. */
  readonly origin: string
  /** The page that the build of the app wrote. */
  readonly template: string
  /** Of each language, to ask for with the page: the app would only ask for them one by one. */
  readonly preloads: Readonly<Record<string, readonly string[]>>
  /** The address of the picture that a shared link shows, or `null` without the art. */
  readonly shareImage: string | null
}

type Page = PrerenderedLanguage['pages'][number]

/** The language of an address without a prefix, and of a visitor whose language the game lacks. */
const DEFAULT_LANGUAGE = 'en'

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => HTML_ESCAPES[character] ?? character)
}

/** The address of the same page in each language, and in the default one for everybody else. */
function alternates(
  languages: readonly PrerenderedLanguage[],
  path: string,
  origin: string,
): { hreflang: string; url: string }[] {
  const urls = languages.flatMap(({ language, pages }) => {
    const page = pages.find((candidate) => candidate.path === path)
    return page === undefined ? [] : [{ hreflang: language, url: `${origin}${page.address}` }]
  })
  const fallback = urls.find(({ hreflang }) => hreflang === DEFAULT_LANGUAGE)
  return fallback === undefined ? urls : [...urls, { hreflang: 'x-default', url: fallback.url }]
}

function canonicalPage({ pages }: PrerenderedLanguage, page: Page): Page {
  return pages.find(({ path }) => path === page.canonicalPath) ?? page
}

/** What Google reads about the game (https://schema.org/VideoGame). `<` would end the element. */
function gameData(page: Page, language: string, url: string, image: string | null): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': ['VideoGame', 'WebApplication'],
    name: 'Beltwork',
    url,
    description: page.description,
    inLanguage: language,
    applicationCategory: 'GameApplication',
    operatingSystem: 'Any',
    gamePlatform: 'Web browser',
    playMode: 'MultiPlayer',
    genre: 'Simulation',
    ...(image === null ? {} : { image }),
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
  }).replaceAll('<', '\\u003c')
}

/** Without the elements that each page writes itself. */
function emptyTemplate(template: string): string {
  return template
    .replace(/\s*<title>[^<]*<\/title>/, '')
    .replace(/\s*<meta\s+(?:name="description"|property="og:[^"]*")[^>]*>/g, '')
}

function withHead(template: string, elements: readonly string[]): string {
  return template.replace('</head>', () => `  ${elements.join('\n    ')}\n  </head>`)
}

function preloadElements(files: readonly string[] = []): string[] {
  return files.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`)
}

/** A page that a search engine may list, in one language, with its content. */
export function publicPage(
  site: SiteBuild,
  languages: readonly PrerenderedLanguage[],
  language: PrerenderedLanguage,
  page: Page,
): string {
  const canonical = canonicalPage(language, page)
  const url = `${site.origin}${canonical.address}`
  const image = site.shareImage === null ? null : `${site.origin}${site.shareImage}`
  const title = escapeHtml(page.title)
  const description = escapeHtml(page.description)
  const head = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<link rel="canonical" href="${url}">`,
    ...alternates(languages, canonical.path, site.origin).map(
      (alternate) =>
        `<link rel="alternate" hreflang="${alternate.hreflang}" href="${alternate.url}">`,
    ),
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Beltwork">',
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${language.locale}">`,
    ...languages
      .filter((other) => other !== language)
      .map((other) => `<meta property="og:locale:alternate" content="${other.locale}">`),
    ...(image === null
      ? []
      : [
          `<meta property="og:image" content="${image}">`,
          '<meta property="og:image:width" content="1200">',
          '<meta property="og:image:height" content="630">',
          '<meta name="twitter:card" content="summary_large_image">',
        ]),
    ...(canonical.path === '/'
      ? [
          `<script type="application/ld+json">${gameData(page, language.language, url, image)}</script>`,
        ]
      : []),
    ...preloadElements(site.preloads[language.language]),
  ]
  return withHead(emptyTemplate(site.template), head)
    .replace(/<html lang="[^"]*"/, `<html lang="${language.language}"`)
    .replace(
      '<div id="root"></div>',
      () => `<div id="root"><div data-prerendered>${staticContent(page.html)}</div></div>`,
    )
}

/**
 * Hidden pictures marked as lazy are not downloaded, and the content security policy takes no style
 * attribute.
 */
function staticContent(html: string): string {
  return html
    .replace(/<link rel="preload"[^>]*>/g, '')
    .replace(/ style="[^"]*"/g, '')
    .replace(/ loading="[^"]*"/g, '')
    .replace(/<img /g, '<img loading="lazy" ')
}

/** For every other address: the pages of the game, those of a link in an email, and unknown ones. */
export function appPage({ template }: Pick<SiteBuild, 'template'>): string {
  return withHead(template, ['<meta name="robots" content="noindex">'])
}

export function sitemap(
  languages: readonly PrerenderedLanguage[],
  { origin }: Pick<SiteBuild, 'origin'>,
): string {
  const entries = languages.flatMap(({ pages }) =>
    pages
      .filter((page) => page.canonicalPath === page.path)
      .map((page) =>
        [
          '  <url>',
          `    <loc>${origin}${page.address}</loc>`,
          ...alternates(languages, page.path, origin).map(
            ({ hreflang, url }) =>
              `    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${url}"/>`,
          ),
          '  </url>',
        ].join('\n'),
      ),
  )
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n')
}

/** Of the router, and only reached through a link in an email, which holds a secret. */
const EMAIL_LINK_PATHS = ['/reset-password', '/chat-report']

export function robots(
  languages: readonly PrerenderedLanguage[],
  { origin }: Pick<SiteBuild, 'origin'>,
): string {
  const prefixes = languages.map(({ pages }) =>
    (pages.find(({ path }) => path === '/')?.address ?? '/').replace(/\/$/, ''),
  )
  return [
    'User-agent: *',
    ...prefixes.flatMap((prefix) => EMAIL_LINK_PATHS.map((path) => `Disallow: ${prefix}${path}`)),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n')
}

/** Of a page in the build, such as `fr/help.html`. nginx serves it at `/fr/help`. */
export function fileOf(address: string): string {
  return address === '/' ? 'index.html' : `${address.slice(1)}.html`
}
