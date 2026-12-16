import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

/**
 * Loads the clock rule blocks of the repository's ESLint config, so the test checks the real
 * selectors and file globs, behind a plain TypeScript parser block (no type information needed).
 */
async function loadClockConfig(): Promise<Linter.Config[]> {
  const configUrl = pathToFileURL(resolve(repoRoot, 'eslint.config.mjs')).href
  const configModule = (await import(configUrl)) as { default: Linter.Config[] }
  const clockBlocks = configModule.default.filter((block) =>
    block.name?.startsWith('beltwork/api-clock'),
  )
  return [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }, ...clockBlocks]
}

/**
 * Lints `code` as if it were the file at `filePath`, relative to the repository root.
 *
 * @returns The ids of the rules that reported, one per message.
 */
async function lint(code: string, filePath = 'apps/api/src/services/example.service.ts') {
  const linter = new Linter({ cwd: repoRoot, configType: 'flat' })
  const messages = linter.verify(code, await loadClockConfig(), {
    filename: resolve(repoRoot, filePath),
  })
  return messages.map((message) => message.ruleId)
}

describe('beltwork/api-clock lint rule', () => {
  it.each([
    ['new Date()', 'const at = new Date()'],
    ['Date.now()', 'const ms = Date.now()'],
    ['Date() without new', 'const text = Date()'],
    ['an uncalled Date.now', 'const read = Date.now'],
    ['computed Date["now"]', "const ms = Date['now']()"],
    ['globalThis.Date', 'const at = new globalThis.Date()'],
    ['performance.now()', 'const ms = performance.now()'],
    [
      'now() in sql template text',
      'declare const sql: any\nconst q = sql`update t set at = now() where id = ${1}`',
    ],
    [
      'CURRENT_TIMESTAMP in sql template text',
      'declare const sql: any\nconst q = sql`update t set at = CURRENT_TIMESTAMP`',
    ],
    ['now() in sql.raw', "declare const sql: any\nconst q = sql.raw('select NOW ()')"],
  ])('rejects %s', async (_label, code) => {
    const ruleIds = await lint(code)
    expect(ruleIds.length).toBeGreaterThan(0)
    expect(ruleIds.every((id) => id?.startsWith('no-restricted-'))).toBe(true)
  })

  it.each([
    ['date arithmetic', 'declare const at: Date\nconst later = new Date(at.getTime() + 1_000)'],
    ['parsing', "const at = new Date('2026-01-01T00:00:00.000Z')"],
    ['the injected clock', 'declare const clock: { now(): Date }\nconst at = clock.now()'],
    ['a clock-free sql template', 'declare const sql: any\nconst q = sql`select ${1}`'],
  ])('allows %s', async (_label, code) => {
    expect(await lint(code)).toEqual([])
  })

  it.each([
    'apps/api/src/routes/example.routes.ts',
    'apps/api/src/http/example.ts',
    'apps/api/src/server.ts',
    'apps/api/src/db/example.ts',
  ])('applies to %s', async (filePath) => {
    expect(await lint('const ms = Date.now()', filePath)).toEqual(['no-restricted-syntax'])
  })

  it.each([
    'apps/api/src/clock.ts',
    'apps/api/src/scripts/example.ts',
    'apps/api/src/test/example.ts',
    'apps/api/src/services/example.service.test.ts',
  ])('does not apply to %s', async (filePath) => {
    expect(await lint('const ms = Date.now()', filePath)).toEqual([])
  })

  describe('in event handlers', () => {
    const handlerPath = 'apps/api/src/services/domain-events/handlers/example.handler.ts'
    const utilsPath = 'apps/api/src/services/domain-events/game-domain-event-utils.ts'

    it.each([
      ['services.clock.now()', 'declare const input: any\nconst at = input.services.clock.now()'],
      ['computed ["clock"]', "declare const services: any\nconst at = services['clock'].now()"],
      ['destructured clock', 'declare const services: any\nconst { clock } = services'],
    ])('rejects %s', async (_label, code) => {
      expect(await lint(code, handlerPath)).toEqual(['no-restricted-syntax'])
      expect(await lint(code, utilsPath)).toEqual(['no-restricted-syntax'])
    })

    it('still rejects Date.now()', async () => {
      expect(await lint('const ms = Date.now()', handlerPath)).toEqual(['no-restricted-syntax'])
    })

    it('allows effectiveAt', async () => {
      expect(
        await lint(
          'declare const input: { effectiveAt: Date }\nconst at = input.effectiveAt',
          handlerPath,
        ),
      ).toEqual([])
    })

    it('allows services.clock in the handler that opens a contract week, and only there, but still rejects Date.now()', async () => {
      const contractWeekOpenPath =
        'apps/api/src/services/domain-events/handlers/contract-week-open.handler.ts'
      const readClock = 'declare const services: any\nconst at = services.clock.now()'
      expect(await lint(readClock, contractWeekOpenPath)).toEqual([])
      expect(await lint('const ms = Date.now()', contractWeekOpenPath)).toEqual([
        'no-restricted-syntax',
      ])
      expect(await lint(readClock, handlerPath)).toEqual(['no-restricted-syntax'])
    })

    it('leaves services.clock allowed elsewhere', async () => {
      expect(await lint('declare const services: any\nconst at = services.clock.now()')).toEqual([])
    })
  })
})
