import { execFile } from 'node:child_process'
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { PrerenderedLanguage } from '../src/prerender/prerenderedLanguage'
import { appPage, fileOf, publicPage, robots, sitemap, type SiteBuild } from './sitePages.ts'

/**
 * The last step of `npm run build`: writes the public pages in every language into `dist`, with
 * their texts, so that search engines and link previews need to run no script (ADR-0024). `app.html`
 * serves every other address.
 *
 * It runs itself once per language, since a module of the app reads its texts when it loads.
 */

const webRoot = fileURLToPath(new URL('..', import.meta.url))
const outputDirectory = path.join(webRoot, 'dist')
const entry = path.join(webRoot, 'node_modules/.tmp/prerender/entry.js')

const LANGUAGE_FILES = /^\.\.\/\.\.\/locales\/(\w+)\.po$/
const SHARE_IMAGE = '/img/landing/share.jpg'

type Entry = { prerenderLanguage(language: string): Promise<PrerenderedLanguage> }

type Manifest = Record<string, { file: string; imports?: string[] }>

/** A file of the build with those it imports. */
function withImports(manifest: Manifest, key: string, files = new Set<string>()): Set<string> {
  const chunk = manifest[key]
  if (chunk === undefined) {
    throw new Error(`the build has no ${key}`)
  }
  if (!files.has(chunk.file)) {
    files.add(chunk.file)
    chunk.imports?.forEach((imported) => withImports(manifest, imported, files))
  }
  return files
}

/** `null` in a checkout without the files of Git LFS. */
async function writeShareImage(): Promise<string | null> {
  const source = path.join(webRoot, 'public/assets/landing/station.png')
  const file = await open(source)
  const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0)
  await file.close()
  if (buffer.toString('latin1', 1) !== 'PNG') {
    return null
  }
  const { default: sharp } = await import('sharp')
  const target = path.join(outputDirectory, SHARE_IMAGE)
  await mkdir(path.dirname(target), { recursive: true })
  await sharp(source)
    .resize({ width: 1200, height: 630, fit: 'cover' })
    .flatten({ background: '#060a13' })
    .jpeg({ quality: 82 })
    .toFile(target)
  return SHARE_IMAGE
}

async function write(file: string, content: string): Promise<void> {
  const target = path.join(outputDirectory, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

async function prerenderInProcess(language: string): Promise<PrerenderedLanguage> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [fileURLToPath(import.meta.url), language],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  return JSON.parse(stdout) as PrerenderedLanguage
}

async function prerenderSite(): Promise<void> {
  const manifestFile = path.join(outputDirectory, '.vite/manifest.json')
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as Manifest
  const loaded = withImports(manifest, 'index.html')
  const preloads = Object.fromEntries(
    Object.keys(manifest).flatMap((key) => {
      const language = LANGUAGE_FILES.exec(key)?.[1]
      const files = [key, 'src/startApp.tsx'].flatMap((name) => [...withImports(manifest, name)])
      return language === undefined
        ? []
        : [[language, [...new Set(files)].filter((file) => !loaded.has(file))]]
    }),
  )
  const site: SiteBuild = {
    origin: (process.env.VITE_SITE_ORIGIN || 'https://beltwork.nofl.uk').replace(/\/$/, ''),
    template: await readFile(path.join(outputDirectory, 'index.html'), 'utf8'),
    preloads,
    shareImage: await writeShareImage(),
  }
  const languages = await Promise.all(Object.keys(preloads).sort().map(prerenderInProcess))

  const pages = languages.flatMap((language) => language.pages.map((page) => ({ language, page })))
  await Promise.all([
    ...pages.map(({ language, page }) =>
      write(fileOf(page.address), publicPage(site, languages, language, page)),
    ),
    write('app.html', appPage(site)),
    write('sitemap.xml', sitemap(languages, site)),
    write('robots.txt', robots(languages, site)),
    rm(path.dirname(manifestFile), { recursive: true }),
  ])
  console.log(`prerendered ${pages.length} pages in ${languages.length} languages`)
}

/** Modules of the app register listeners when they load, so they need the objects of a browser. */
async function pretendToBeBrowser(): Promise<void> {
  const { JSDOM } = await import('jsdom')
  const { window } = new JSDOM('', { url: 'https://localhost/' })
  const { document, localStorage, sessionStorage } = window
  Object.assign(globalThis, { window, document, localStorage, sessionStorage })
}

const language = process.argv[2]
if (language === undefined) {
  await prerenderSite()
} else {
  await pretendToBeBrowser()
  const { prerenderLanguage } = (await import(entry)) as Entry
  const output = JSON.stringify(await prerenderLanguage(language))
  process.stdout.write(output, () => process.exit())
}
