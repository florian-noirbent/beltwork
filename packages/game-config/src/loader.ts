import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  safeParseGameCatalog,
  validateConfigFiles,
  type GameCatalog,
  type ParseGameCatalogOptions,
} from './catalog.js'
import { GAME_CONFIG_FILES, GAME_CONFIG_KEYS, type RawGameConfig } from './files.js'
import { GameConfigError, type GameConfigIssue } from './issues.js'

/** Kept out of the main entry point so that the web client never imports `node:fs`. */

/**
 * `src/loader.ts` and `dist/loader.js` both sit two levels below the package root, so the path
 * works for both.
 */
export function defaultGameConfigDir(): string {
  return fileURLToPath(new URL('../../../gameconfig', import.meta.url))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function readGameConfigFiles(
  dir: string,
): Promise<{ raw: Partial<RawGameConfig>; issues: GameConfigIssue[] }> {
  const issues: GameConfigIssue[] = []
  const raw: Partial<RawGameConfig> = {}

  await Promise.all(
    GAME_CONFIG_KEYS.map(async (key) => {
      const { fileName } = GAME_CONFIG_FILES[key]
      let text: string
      try {
        text = await readFile(join(dir, fileName), 'utf8')
      } catch (error) {
        issues.push({
          file: fileName,
          path: [],
          message: `cannot read file: ${errorMessage(error)}`,
        })
        return
      }
      try {
        raw[key] = JSON.parse(text) as unknown
      } catch (error) {
        issues.push({ file: fileName, path: [], message: `invalid JSON: ${errorMessage(error)}` })
      }
    }),
  )

  return { raw, issues }
}

export async function findUnregisteredConfigFiles(dir: string): Promise<GameConfigIssue[]> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    // `readGameConfigFiles` reports a missing directory, once per file.
    return []
  }
  const registered = new Set<string>(GAME_CONFIG_KEYS.map((key) => GAME_CONFIG_FILES[key].fileName))
  return entries
    .filter((name) => name.endsWith('.json') && !registered.has(name))
    .sort()
    .map((file) => ({
      file,
      path: [],
      message: 'no schema covers this file; register it in packages/game-config/src/files.ts',
    }))
}

function isComplete(raw: Partial<RawGameConfig>): raw is RawGameConfig {
  return GAME_CONFIG_KEYS.every((key) => key in raw)
}

/** Collects every problem before failing. It does not cache: call it once at process start. */
export async function loadGameCatalog(
  dir: string = defaultGameConfigDir(),
  options: ParseGameCatalogOptions = {},
): Promise<GameCatalog> {
  const [{ raw, issues: readIssues }, unregisteredIssues] = await Promise.all([
    readGameConfigFiles(dir),
    findUnregisteredConfigFiles(dir),
  ])
  if (readIssues.length > 0 || !isComplete(raw)) {
    // Reference rules need every file, but the files that were read can still be checked.
    const schemaIssues = validateConfigFiles(raw).issues
    throw new GameConfigError([...readIssues, ...schemaIssues, ...unregisteredIssues], dir)
  }
  const result = safeParseGameCatalog(raw, options)
  const issues = [...(result.success ? [] : result.issues), ...unregisteredIssues]
  if (!result.success || issues.length > 0) {
    throw new GameConfigError(issues, dir)
  }
  return result.catalog
}
