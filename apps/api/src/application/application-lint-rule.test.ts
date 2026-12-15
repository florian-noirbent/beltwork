import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

/**
 * Loads the application layer block of the repository's ESLint config, behind a plain TypeScript
 * parser block, so the test checks the real pattern and file glob.
 */
async function loadApplicationConfig(): Promise<Linter.Config[]> {
  const configUrl = pathToFileURL(resolve(repoRoot, 'eslint.config.mjs')).href
  const configModule = (await import(configUrl)) as { default: Linter.Config[] }
  const blocks = configModule.default.filter((block) => block.name === 'beltwork/api-application')
  return [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }, ...blocks]
}

/**
 * Lints `code` as if it were the file at `filePath`, relative to the repository root.
 *
 * @returns The ids of the rules that reported, one per message.
 */
async function lint(code: string, filePath = 'apps/api/src/application/example.ts') {
  const linter = new Linter({ cwd: repoRoot, configType: 'flat' })
  const messages = linter.verify(code, await loadApplicationConfig(), {
    filename: resolve(repoRoot, filePath),
  })
  return messages.map((message) => message.ruleId)
}

describe('beltwork/api-application lint rule', () => {
  it.each([
    ['drizzle-orm', "import { eq } from 'drizzle-orm'"],
    ['a drizzle-orm subpath', "import { pgTable } from 'drizzle-orm/pg-core'"],
    ['pg', "import { Pool } from 'pg'"],
    ['fastify', "import type { FastifyInstance } from 'fastify'"],
    ['the database client, even as a type', "import type { Tx } from '../db/client.js'"],
    ['an adapter', "import { DrizzleStationRepository } from '../infra/station.repository.js'"],
    ['a route', "import { stationRoutes } from '../routes/station.routes.js'"],
    ['an HTTP helper', "import { requireSession } from '../http/session.js'"],
    ['a service', "import { createStationForPlayer } from '../services/station.service.js'"],
    [
      'a module below a service folder',
      "import { stationEventScope } from '../services/domain-events/event-scope.js'",
    ],
  ])('rejects an import of %s', async (_label, code) => {
    expect(await lint(code)).toEqual(['no-restricted-imports'])
  })

  it.each([
    ['the domain', "import type { StationState } from '@beltwork/domain'"],
    ['the contracts', "import type { StationSnapshotResponse } from '@beltwork/contracts'"],
    ['a port', "import type { StationRepository } from './ports/station-repository.js'"],
    ['a pg-prefixed package', "import { x } from 'pgsomething'"],
    [
      'the mining config reader, the one pure service module',
      "import { MINING_DOCKS_BUILDING_ID } from '../services/mining-config.service.js'",
    ],
  ])('accepts an import of %s', async (_label, code) => {
    expect(await lint(code)).toEqual([])
  })

  it('does not apply outside the application layer', async () => {
    expect(await lint("import { eq } from 'drizzle-orm'", 'apps/api/src/infra/example.ts')).toEqual(
      [],
    )
  })
})
