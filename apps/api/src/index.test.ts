import { spawn } from 'node:child_process'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultGameConfigDir } from '@beltwork/game-config/loader'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const apiRoot = fileURLToPath(new URL('..', import.meta.url))

type ProcessResult = { code: number | null; stdout: string; stderr: string }

/** Runs the API entry point with tsx and collects its output once it exits. */
function runApi(env: NodeJS.ProcessEnv): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--conditions=@beltwork/source', 'src/index.ts'],
      { cwd: apiRoot, env: { ...process.env, ...env } },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

describe('API boot', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'beltwork-boot-gameconfig-'))
    await cp(defaultGameConfigDir(), dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('exits with a readable message before listening when the game config is invalid', async () => {
    await writeFile(join(dir, 'map.json'), '{ "coordinate_system": "polar" }', 'utf8')
    await writeFile(join(dir, 'market.json'), '{}', 'utf8')

    const result = await runApi({ GAME_CONFIG_DIR: dir, PORT: '0' })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`API start aborted. Invalid game config in ${dir} (`)
    expect(result.stderr).toContain(
      '  - map.json at coordinate_system: Invalid input: expected "cartesian_2d"',
    )
    expect(result.stderr).toContain(
      '  - map.json at world_bounds: Invalid input: expected object, received undefined',
    )
    expect(result.stderr).toContain('  - market.json: no schema covers this file')
    expect(result.stdout).not.toContain('Server listening')
  }, 30_000)
})
