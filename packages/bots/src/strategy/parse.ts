import type { BotStrategy, GameCatalog } from '@beltwork/game-config'
import { gameRules } from '../game/rules.js'
import { largestStock } from '../game/volume.js'
import { readJsonObject } from './json.js'
import { strategyIds } from './schema.js'

/** A note for the records, not a rule. */
const PLAN_MAX_CHARS = 500

/** `memory` is `null` when the model gave none, which keeps the old one. */
interface ParsedStrategy {
  readonly strategy: BotStrategy
  readonly memory: string | null
}

const NO_STRATEGY: BotStrategy = {
  plan: '',
  build: [],
  produce: [],
  sell: [],
  buy: [],
  mine: [],
  deliver: [],
  haul: false,
}

/**
 * Reads the answer as a change of the current strategy. A field that is missing or wrong keeps its
 * value, an empty list empties it, a line with an unknown id is dropped, and levels and stocks are
 * clamped. So an instruction smuggled into the memory can at worst make the bot play badly.
 */
export function parseStrategyAnswer(
  text: string,
  catalog: GameCatalog,
  memoryMaxChars: number,
  current: BotStrategy,
): ParsedStrategy | null {
  const value = readJsonObject(text)
  const strategy = value === null ? null : toStrategy(value, catalog, current)
  if (value === null || strategy === null) {
    return null
  }
  const memory = typeof value.memory === 'string' ? value.memory.trim() : ''
  return { strategy, memory: memory === '' ? null : memory.slice(0, memoryMaxChars) }
}

/** The config may have changed since it was written. */
export function parseStoredStrategy(value: unknown, catalog: GameCatalog): BotStrategy | null {
  return typeof value === 'object' && value !== null
    ? toStrategy(value as Readonly<Record<string, unknown>>, catalog, NO_STRATEGY)
    : null
}

function toStrategy(
  value: Readonly<Record<string, unknown>>,
  catalog: GameCatalog,
  current: BotStrategy,
): BotStrategy | null {
  if (!Object.keys(NO_STRATEGY).some((field) => (value[field] ?? null) !== null)) {
    return null
  }
  const ids = strategyIds(catalog)
  const rules = gameRules(catalog)
  const stock = (resource: string, units: unknown) =>
    wholeNumber(units, 0, largestStock(rules, resource))
  const strategy: BotStrategy = {
    plan:
      typeof value.plan === 'string' ? value.plan.trim().slice(0, PLAN_MAX_CHARS) : current.plan,
    build: listOr(value.build, current.build, (list) =>
      lines(list).flatMap((line) => {
        const building = knownId(line.building, ids.buildings)
        const maxLevel =
          building === null ? 0 : (catalog.buildingsById.get(building)?.max_level ?? 0)
        const level = wholeNumber(line.level, 1, maxLevel)
        return building === null || level === null ? [] : [{ building, level }]
      }),
    ),
    produce: listOr(value.produce, current.produce, (list) =>
      uniqueLines(list, ids.products).flatMap(({ resource, line }) => {
        const units = stock(resource, line.units)
        return units === null ? [] : [{ resource, units }]
      }),
    ),
    sell: listOr(value.sell, current.sell, (list) =>
      uniqueLines(list, ids.resources).flatMap(({ resource, line }) => {
        const keep = stock(resource, line.keep)
        return keep === null ? [] : [{ resource, keep }]
      }),
    ),
    buy: listOr(value.buy, current.buy, (list) =>
      uniqueLines(list, ids.resources).flatMap(({ resource, line }) => {
        const units = stock(resource, line.units)
        const max_price = wholeNumber(line.max_price, 0, Number.MAX_SAFE_INTEGER)
        return units === null || max_price === null ? [] : [{ resource, units, max_price }]
      }),
    ),
    mine: listOr(value.mine, current.mine, (list) => knownIds(list, ids.rawResources)),
    deliver: listOr(value.deliver, current.deliver, (list) =>
      knownIds(list, ids.contractResources),
    ),
    haul: booleanOr(value.haul, current.haul),
  }
  const usable =
    strategy.haul ||
    [
      strategy.build,
      strategy.produce,
      strategy.sell,
      strategy.buy,
      strategy.mine,
      strategy.deliver,
    ].some((list) => list.length > 0)
  return usable ? { ...strategy, build: withoutRepeats(strategy.build) } : null
}

function listOr<Entry>(
  value: unknown,
  current: readonly Entry[],
  read: (list: readonly unknown[]) => Entry[],
): Entry[] {
  if (!Array.isArray(value)) {
    return [...current]
  }
  const entries = read(value)
  return entries.length === 0 && value.length > 0 ? [...current] : entries
}

function booleanOr(value: unknown, current: boolean): boolean {
  if (value === true || value === 'true') {
    return true
  }
  return value === false || value === 'false' ? false : current
}

function lines(list: readonly unknown[]): Readonly<Record<string, unknown>>[] {
  return list.filter(
    (entry): entry is Readonly<Record<string, unknown>> =>
      typeof entry === 'object' && entry !== null,
  )
}

function uniqueLines(list: readonly unknown[], ids: readonly string[]) {
  const seen = new Set<string>()
  return lines(list).flatMap((line) => {
    const resource = knownId(line.resource, ids)
    if (resource === null || seen.has(resource)) {
      return []
    }
    seen.add(resource)
    return [{ resource, line }]
  })
}

function withoutRepeats(build: BotStrategy['build']): BotStrategy['build'] {
  const seen = new Set<string>()
  return build.filter(({ building, level }) => {
    const key = `${building}:${String(level)}`
    return !seen.has(key) && seen.add(key)
  })
}

function knownIds(list: readonly unknown[], ids: readonly string[]): string[] {
  return [...new Set(list.flatMap((entry) => knownId(entry, ids) ?? []))]
}

function knownId(value: unknown, ids: readonly string[]): string | null {
  const id =
    typeof value === 'string'
      ? value
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_')
      : ''
  return ids.includes(id) ? id : null
}

/** Accepts a string that writes a number. `null` for anything else. */
function wholeNumber(value: unknown, min: number, max: number): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : null
}
