import { createHash } from 'node:crypto'
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Plugin } from 'vite'

/**
 * Serves the generated art at the size the game draws it.
 *
 * The source PNGs under `public/assets` are 1024 px squares kept in Git LFS. Before the dev server
 * or a build starts, this plugin writes a WebP copy of each into `public/img` (git-ignored). A
 * source that is not a PNG yet (a Git LFS pointer) is skipped with a warning. After a build, the
 * sources are removed from the output, which keeps about 45 MB of PNG out of the web image.
 */

const SOURCE_ROOT = 'assets'

const OUTPUT_ROOT = 'img'

/**
 * In pixels, for each folder under `public/assets`: the largest size the family is drawn at on a 2x
 * screen.
 */
const OUTPUT_WIDTHS: Readonly<Record<string, number>> = {
  'icons/buildings': 512,
  'icons/stations': 256,
  'icons/hubs': 256,
  'icons/cyclers': 256,
  // The landing page shows it large.
  'icons/cyclers/aldrin_cycler': 1024,
  'icons/ressources': 256,
  'icons/blueprints': 256,
  'icons/asteroids': 256,
  'icons/players': 256,
  station: 640,
  'station/platform': 2048,
  page: 1920,
  // The screenshots of the landing page.
  landing: 720,
  'landing/station': 2560,
}

const WEBP_QUALITY = 82
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47])

/** The entry of the file (without extension) if there is one, else the entry of its folder. */
function outputWidthFor(relativePath: string): number {
  const withoutExtension = relativePath.replace(/\.png$/i, '')
  const folder = path.posix.dirname(relativePath)
  return OUTPUT_WIDTHS[withoutExtension] ?? OUTPUT_WIDTHS[folder] ?? 256
}

async function listPngs(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...(await listPngs(path.join(directory, entry.name), relative)))
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) {
      files.push(relative)
    }
  }
  return files
}

async function isNewer(source: string, target: string): Promise<boolean> {
  try {
    const [sourceStat, targetStat] = await Promise.all([stat(source), stat(target)])
    return sourceStat.mtimeMs > targetStat.mtimeMs
  } catch {
    return true
  }
}

/** Writes the copies that are missing or older than their source. */
async function writeOptimizedImages(
  publicDirectory: string,
  log: { info: (message: string) => void; warn: (message: string) => void },
): Promise<{ written: number; skipped: number }> {
  const sourceRoot = path.join(publicDirectory, SOURCE_ROOT)
  const outputRoot = path.join(publicDirectory, OUTPUT_ROOT)
  const { default: sharp } = await import('sharp')
  let written = 0
  let skipped = 0

  for (const relative of await listPngs(sourceRoot)) {
    const source = path.join(sourceRoot, relative)
    const target = path.join(outputRoot, relative.replace(/\.png$/i, '.webp'))
    if (!(await isNewer(source, target))) {
      continue
    }

    const bytes = await readFile(source)
    if (!bytes.subarray(0, 4).equals(PNG_SIGNATURE)) {
      log.warn(`optimized images: ${SOURCE_ROOT}/${relative} is not a PNG (Git LFS pointer?)`)
      skipped += 1
      continue
    }

    const output = await sharp(bytes)
      .resize({ width: outputWidthFor(relative), withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY, alphaQuality: 90, effort: 4 })
      .toBuffer()
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, output)
    written += 1
  }

  if (written > 0) {
    log.info(`optimized images: wrote ${written} WebP copies to public/${OUTPUT_ROOT}`)
  }
  return { written, skipped }
}

const MANIFEST_MODULE = 'virtual:beltwork-images'
const RESOLVED_MANIFEST_MODULE = `\0${MANIFEST_MODULE}`

async function isPng(file: string): Promise<boolean> {
  const handle = await open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0)
    return bytesRead === 4 && buffer.equals(PNG_SIGNATURE)
  } finally {
    await handle.close()
  }
}

/**
 * The images whose source is a real PNG, so the client only asks for images that exist, each with
 * the hash of its copy.
 */
async function listImageVersions(publicDirectory: string): Promise<Record<string, string>> {
  const sourceRoot = path.join(publicDirectory, SOURCE_ROOT)
  const versions: Record<string, string> = {}
  for (const relative of (await listPngs(sourceRoot)).sort()) {
    if (await isPng(path.join(sourceRoot, relative))) {
      const name = relative.replace(/\.png$/i, '')
      const copy = await readFile(path.join(publicDirectory, OUTPUT_ROOT, `${name}.webp`))
      versions[name] = createHash('sha256').update(copy).digest('hex').slice(0, 10)
    }
  }
  return versions
}

/** Adds the version to the images a stylesheet names, as `getImagePath` does in the client. */
export function addImageVersions(css: string, versions: Readonly<Record<string, string>>): string {
  return css.replace(/\/img\/([\w/-]+)\.webp(?!\?)/g, (url, name: string) =>
    versions[name] === undefined ? url : `${url}?v=${versions[name]}`,
  )
}

/**
 * Also serves the images that exist and their versions as the module `virtual:beltwork-images`, and
 * adds the versions to the stylesheets. Under Vitest the module is empty, so tests see the base
 * icons whatever art the checkout holds.
 */
export function optimizedImagesPlugin(): Plugin {
  let publicDirectory = ''
  let outputDirectory = ''
  let versions: Record<string, string> = {}
  return {
    name: 'beltwork:optimized-images',
    // Before Vite resolves the addresses of the stylesheets.
    enforce: 'pre',
    configResolved(config) {
      publicDirectory = config.publicDir
      outputDirectory = path.resolve(config.root, config.build.outDir)
    },
    resolveId(id) {
      return id === MANIFEST_MODULE ? RESOLVED_MANIFEST_MODULE : undefined
    },
    load(id) {
      return id === RESOLVED_MANIFEST_MODULE
        ? `export const imageVersions = ${JSON.stringify(versions)}\n`
        : undefined
    },
    transform(code, id) {
      return id.endsWith('.css') && code.includes(`/${OUTPUT_ROOT}/`)
        ? { code: addImageVersions(code, versions), map: null }
        : undefined
    },
    async closeBundle() {
      if (process.env.VITEST || !publicDirectory || !outputDirectory) {
        return
      }
      // Only the folders of the sources: the build's own files share the `assets` folder.
      const sourceFolders = await readdir(path.join(publicDirectory, SOURCE_ROOT), {
        withFileTypes: true,
      })
      for (const folder of sourceFolders.filter((entry) => entry.isDirectory())) {
        await rm(path.join(outputDirectory, SOURCE_ROOT, folder.name), {
          recursive: true,
          force: true,
        })
      }
    },
    async buildStart() {
      if (process.env.VITEST || !publicDirectory) {
        return
      }
      await writeOptimizedImages(publicDirectory, {
        info: (message) => this.info(message),
        warn: (message) => this.warn(message),
      })
      versions = await listImageVersions(publicDirectory)
    },
  }
}
