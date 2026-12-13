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

/**
 * Node.js loader for the game config. Kept out of the main entry point so that code that only
 * needs schemas and types (the web client, a pure domain package) never imports `node:fs`.
 */

/**
 * The repository's `gameconfig/` directory, resolved from this file's location.
 *
 * Both `src/loader.ts` and the built `dist/loader.js` sit two levels below the package root, which
 * sits at `packages/game-config`, so the path is the same in development and in the API image.
 *
 * @returns Absolute directory path.
 */
export function defaultGameConfigDir(): string {
  return fileURLToPath(new URL('../../../gameconfig', import.meta.url))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reads and JSON-parses every registered config file in a directory.
 *
 * @param dir Directory that holds the files.
 * @returns Parsed files, and one issue per file that is missing, unreadable or not JSON. When
 * `issues` is not empty, the files it names are absent from `raw`.
 */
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

/**
 * Finds JSON files in a directory that no schema in the registry covers.
 *
 * @param dir Directory that holds the config files.
 * @returns One issue per unregistered `.json` file. Empty when the directory cannot be listed.
 */
export async function findUnregisteredConfigFiles(dir: string): Promise<GameConfigIssue[]> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    // A missing directory is reported by readGameConfigFiles, once per file.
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

/**
 * Reads, validates and builds the game catalog from a directory.
 *
 * Every problem is collected before failing: unreadable files, schema errors in every file that
 * could be read, broken cross-file references, and JSON files that have no schema. Reference rules
 * run only when every file was read and passed its schema.
 *
 * Call it once at process start and inject the result. It does not cache: two calls read the
 * files twice.
 *
 * @param dir Directory that holds the config files. Defaults to {@link defaultGameConfigDir}.
 * @param options Optional reference rule override, for tests.
 * @returns The immutable catalog.
 * @throws GameConfigError listing every issue, with the directory in its message.
 */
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
