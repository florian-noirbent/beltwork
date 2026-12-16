import { loadGameCatalog } from '@beltwork/game-config/loader'
import { parseArgs } from 'node:util'
import { formatReport } from './format.js'
import { economyReport } from './report.js'
import { DAY_MS, runEconomy, type RunOptions } from './run.js'

/**
 * The long run of the economy harness (roadmap item `P7-06`): `npm run economy:simulate` plays the
 * default bots on the repository's config and prints the report that `README.md` next to this file
 * documents. The CI test (`economy.test.ts`) plays a short run and asserts the rules; this script
 * asserts nothing beyond the checks of the world, and is for reading the numbers.
 *
 * Options, all optional:
 * - `--weeks <n>`: contract weeks to play, 26 by default.
 * - `--players <n>`: daily active players, 10 by default.
 * - `--players-change <week>:<n>`: from week `<week>` (counted from 1) on, `<n>` players.
 * - `--policy compete|hold_back`: how the delivering bots fill the contracts, `compete` by default.
 * - `--seed <text>`: the seed of the cycler paths, `cycler.seed` of the config by default.
 * - `--drift-half-life-days <days>`: a hub stock drift that the game does not have (D21), for owner
 *   question Q1 of `gameconfig/README.md`.
 */

const DEFAULT_WEEKS = 26
const DEFAULT_PLAYERS = 10

const { values } = parseArgs({
  options: {
    weeks: { type: 'string' },
    players: { type: 'string' },
    'players-change': { type: 'string' },
    policy: { type: 'string' },
    seed: { type: 'string' },
    'drift-half-life-days': { type: 'string' },
  },
  strict: true,
})

/** A whole number of at least `min` from an option, or `fallback` when the option is absent. */
function wholeNumber(
  name: string,
  text: string | undefined,
  fallback: number,
  min: number,
): number {
  if (text === undefined) {
    return fallback
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min) {
    throw new Error(`--${name} must be a whole number of at least ${String(min)}, got ${text}`)
  }
  return value
}

function playersOption(): RunOptions['players'] {
  const initial = wholeNumber('players', values.players, DEFAULT_PLAYERS, 0)
  const change = values['players-change']
  if (change === undefined) {
    return { initial, changesAtWeek: null, changed: initial }
  }
  const [week, changed, ...rest] = change.split(':')
  if (week === undefined || changed === undefined || rest.length > 0) {
    throw new Error(`--players-change must be <week>:<n>, got ${change}`)
  }
  return {
    initial,
    changesAtWeek: wholeNumber('players-change', week, 1, 1) - 1,
    changed: wholeNumber('players-change', changed, initial, 0),
  }
}

function policyOption(): RunOptions['policy'] {
  const policy = values.policy ?? 'compete'
  if (policy !== 'compete' && policy !== 'hold_back') {
    throw new Error(`--policy must be compete or hold_back, got ${policy}`)
  }
  return policy
}

function driftOption(): RunOptions['drift'] {
  const text = values['drift-half-life-days']
  if (text === undefined) {
    return null
  }
  const days = Number(text)
  if (!(Number.isFinite(days) && days > 0)) {
    throw new Error(`--drift-half-life-days must be a number above zero, got ${text}`)
  }
  return { halfLifeMs: days * DAY_MS }
}

const options: RunOptions = {
  weeks: wholeNumber('weeks', values.weeks, DEFAULT_WEEKS, 1),
  players: playersOption(),
  policy: policyOption(),
  drift: driftOption(),
  ...(values.seed === undefined ? {} : { cyclerSeed: values.seed }),
}
const catalog = await loadGameCatalog()
const run = runEconomy(catalog.config, options)
process.stdout.write(formatReport(run, economyReport(run)))
