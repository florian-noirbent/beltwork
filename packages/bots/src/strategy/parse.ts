import type { BotStrategy, GameCatalog } from '@beltwork/game-config'
import { gameRules } from '../game/rules.js'
import { largestStock } from '../game/volume.js'
import { readJsonObject } from './json.js'
import { strategyIds } from './schema.js'

/** The longest `plan` kept, in characters. It is a note for the records, not a rule. */
const PLAN_MAX_CHARS = 500

/** A valid strategy answer. `memory` is `null` when the model gave none, which keeps the old one. */
export interface ParsedStrategy {
  readonly strategy: BotStrategy
  readonly memory: string | null
}

/**
 * Reads the answer of the strategy model. It is tolerant: it drops every line that names an unknown
 * id or no number, and clamps levels and stocks to what the game allows, so a bad line costs only
 * itself and an instruction smuggled into the memory can at worst make the bot play badly.
 *
 * @param memoryMaxChars The size of the memory (`ai.memory_max_chars`).
 * @returns The strategy, or `null` when the text holds no JSON object or no usable line.
 */
export function parseStrategyAnswer(
  text: string,
  catalog: GameCatalog,
  memoryMaxChars: number,
): ParsedStrategy | null {
  const value = readJsonObject(text)
  const strategy = value === null ? null : toStrategy(value, catalog)
  if (value === null || strategy === null) {
    return null
  }
  const memory = typeof value.memory === 'string' ? value.memory.trim() : ''
  return { strategy, memory: memory === '' ? null : memory.slice(0, memoryMaxChars) }
}

/** Checks a stored strategy again: the config may have changed since it was written. */
export function parseStoredStrategy(value: unknown, catalog: GameCatalog): BotStrategy | null {
  return typeof value === 'object' && value !== null
    ? toStrategy(value as Readonly<Record<string, unknown>>, catalog)
    : null
}

function toStrategy(
  value: Readonly<Record<string, unknown>>,
  catalog: GameCatalog,
): BotStrategy | null {
  const ids = strategyIds(catalog)
  const rules = gameRules(catalog)
  const stock = (resource: string, units: unknown) =>
    wholeNumber(units, 0, largestStock(rules, resource))
  const strategy: BotStrategy = {
    plan: typeof value.plan === 'string' ? value.plan.trim().slice(0, PLAN_MAX_CHARS) : '',
    build: lines(value.build).flatMap((line) => {
      const building = knownId(line.building, ids.buildings)
      const maxLevel = building === null ? 0 : (catalog.buildingsById.get(building)?.max_level ?? 0)
      const level = wholeNumber(line.level, 1, maxLevel)
      return building === null || level === null ? [] : [{ building, level }]
    }),
    produce: uniqueLines(value.produce, ids.products).flatMap(({ resource, line }) => {
      const units = stock(resource, line.units)
      return units === null ? [] : [{ resource, units }]
    }),
    sell: uniqueLines(value.sell, ids.resources).flatMap(({ resource, line }) => {
      const keep = stock(resource, line.keep)
      return keep === null ? [] : [{ resource, keep }]
    }),
    buy: uniqueLines(value.buy, ids.resources).flatMap(({ resource, line }) => {
      const units = stock(resource, line.units)
      const max_price = wholeNumber(line.max_price, 0, Number.MAX_SAFE_INTEGER)
      return units === null || max_price === null ? [] : [{ resource, units, max_price }]
    }),
    mine: knownIds(value.mine, ids.rawResources),
    deliver: knownIds(value.deliver, ids.contractResources),
    haul: value.haul === true,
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

/** The object entries of a list, none when the value is not a list. */
function lines(value: unknown): Readonly<Record<string, unknown>>[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Readonly<Record<string, unknown>> =>
          typeof entry === 'object' && entry !== null,
      )
    : []
}

/** The lines that name a known resource, the first of each. */
function uniqueLines(value: unknown, ids: readonly string[]) {
  const seen = new Set<string>()
  return lines(value).flatMap((line) => {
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

function knownIds(value: unknown, ids: readonly string[]): string[] {
  const list: readonly unknown[] = Array.isArray(value) ? value : []
  return [...new Set(list.flatMap((entry) => knownId(entry, ids) ?? []))]
}

function knownId(value: unknown, ids: readonly string[]): string | null {
  const id = typeof value === 'string' ? value.trim() : ''
  return ids.includes(id) ? id : null
}

/** A finite number, or a string that writes one, rounded and clamped; `null` for anything else. */
function wholeNumber(value: unknown, min: number, max: number): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : null
}
