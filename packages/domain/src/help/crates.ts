import type { DeepReadonly, HelpConfig } from '@beltwork/game-config'
import { DomainError } from '../errors.js'
import type { Random01 } from '../map/placement.js'

const HOUR_MS = 3_600_000
const PERMILLE = 1000

export type HelpRules = DeepReadonly<HelpConfig>

export interface HelpCrateLine {
  readonly resourceId: string
  readonly quantity: number
}

/** What one player sends another. It always travels whole. */
export interface HelpCrate {
  /** One line per resource. */
  readonly lines: readonly HelpCrateLine[]
  /** At the base value of each resource. */
  readonly valueCredits: number
}

/**
 * The crates that a player may choose from, no two with the same kinds of goods. The same numbers
 * from `random01` give the same crates.
 *
 * @throws Error when the config has no crate for the tier, or no value for a resource.
 */
export function drawHelpCrates(
  rules: HelpRules,
  tier: number,
  baseValues: ReadonlyMap<string, number>,
  random01: Random01,
): HelpCrate[] {
  const range = rules.crates.find((crate) => crate.tier === tier)
  if (range === undefined) {
    throw new Error(`no help crate is defined for the station tier ${String(tier)}`)
  }
  const pool = combinationsOf(range.resource_keys, rules.resources_per_crate)
  const crates: HelpCrate[] = []
  while (crates.length < rules.options) {
    const [resourceIds] = pool.splice(Math.floor(random01() * pool.length), 1)
    if (resourceIds === undefined) {
      throw new Error(`the resources of tier ${String(tier)} make too few different help crates`)
    }
    const { min_value_credits: min, max_value_credits: max } = range
    const share = (min + random01() * (max - min)) / resourceIds.length
    crates.push(crateOf(resourceIds, share, baseValues))
  }
  return crates
}

function crateOf(
  resourceIds: readonly string[],
  shareCredits: number,
  baseValues: ReadonlyMap<string, number>,
): HelpCrate {
  let valueCredits = 0
  const lines = resourceIds.map((resourceId) => {
    const value = baseValues.get(resourceId)
    if (value === undefined) {
      throw new Error(`the help crates have no value for the resource ${resourceId}`)
    }
    const quantity = Math.max(1, Math.round(shareCredits / value))
    valueCredits += quantity * value
    return { resourceId, quantity }
  })
  return { lines, valueCredits }
}

function combinationsOf<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) {
    return [[]]
  }
  return items.flatMap((item, index) =>
    combinationsOf(items.slice(index + 1), size - 1).map((rest) => [item, ...rest]),
  )
}

/** The belt reputation of the player who sends the crate. */
export function helpReputation(crate: Pick<HelpCrate, 'valueCredits'>, rules: HelpRules): number {
  const points = Math.round((crate.valueCredits * rules.reputation_permille) / PERMILLE)
  if (!Number.isSafeInteger(points) || points < 0) {
    throw new DomainError('invalid_trade_input', `a help crate gives ${String(points)} reputation`)
  }
  return points
}

/** When a request made at `requestedAt` expires, unless someone sends the crate before. */
export function helpRequestExpiresAt(requestedAt: number, rules: HelpRules): number {
  return requestedAt + rules.request_open_hours * HOUR_MS
}
