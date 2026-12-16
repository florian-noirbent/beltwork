import { resolve } from 'node:path'
import { GameConfigError } from '../issues.js'
import type { GameCatalog } from '../catalog.js'
import { defaultGameConfigDir, loadGameCatalog } from '../loader.js'

/** How many templates the issuing hubs of `contracts.json` list together. */
function contractTemplateCount(catalog: GameCatalog): number {
  return catalog.config.contracts.issuers.reduce((sum, issuer) => sum + issuer.templates.length, 0)
}

/**
 * `npm run config:validate [-- <dir>]`: validates the game config and exits non-zero on error.
 *
 * With no argument it checks the repository's `gameconfig/` directory. A relative `<dir>` is
 * resolved from the repository root.
 */
async function main(): Promise<void> {
  const argument = process.argv[2]
  // npm runs workspace scripts from the package folder. INIT_CWD is the folder npm was started
  // from, which is the repository root for `npm run config:validate`.
  const baseDir = process.env.INIT_CWD ?? process.cwd()
  const dir = argument === undefined ? defaultGameConfigDir() : resolve(baseDir, argument)
  try {
    const catalog = await loadGameCatalog(dir)
    const counts = [
      `${catalog.resourcesById.size} resources`,
      `${catalog.buildingsById.size} buildings`,
      `${catalog.blueprintsById.size} blueprints`,
      `${catalog.asteroidTemplatesById.size} asteroid templates`,
      `${catalog.hubsById.size} hubs`,
      `${contractTemplateCount(catalog)} contract templates`,
      `${catalog.config.objectives.objectives.length} objectives`,
    ].join(', ')
    process.stdout.write(`Game config is valid (${dir}): ${counts}.\n`)
  } catch (error) {
    if (error instanceof GameConfigError) {
      process.stderr.write(`${error.message}\n`)
    } else {
      process.stderr.write(`Game config validation failed: ${String(error)}\n`)
    }
    process.exitCode = 1
  }
}

void main()
