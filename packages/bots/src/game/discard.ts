import type { BotProfileConfig } from '@beltwork/game-config'
import type { BuildStep } from './build.js'
import { balanceFor, type Need } from './demand.js'
import { reservedUnits } from './needs.js'
import type { GameRules } from './rules.js'
import { permille, unitsOf, type Units } from './units.js'
import { inventoryOf, type GameView } from './view.js'
import { unitVolumeCm3 } from './volume.js'

/**
 * What to throw away to bring the storage below the share of the profile, the least value for its
 * room first: the goods that no need takes, then those of later needs, never what the next building
 * step and the water reserve take.
 */
export function discardsFor(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  needs: readonly Need[],
  step: BuildStep | null,
): Units {
  const { used_cm3, capacity_cm3 } = view.station.status.storage
  let excessCm3 = used_cm3 - capacity_cm3 * permille(profile.storage_high_permille)
  const { spare } = balanceFor(view, rules, needs)
  const reserved = reservedUnits(profile, step)
  const goods = [...inventoryOf(view)]
    .map(([resource, held]) => ({ resource, held, volume: unitVolumeCm3(rules, resource) }))
    .filter(({ volume }) => volume > 0)
    .sort(
      (left, right) =>
        unitsOf(rules.values, left.resource) / left.volume -
        unitsOf(rules.values, right.resource) / right.volume,
    )
  const discards = new Map<string, number>()
  const drop = (mayGo: (resource: string, held: number) => number): void => {
    for (const { resource, held, volume } of goods) {
      const gone = unitsOf(discards, resource)
      // One unit more than the excess, since a share at the mark is still high.
      const wanted = excessCm3 < 0 ? 0 : Math.floor(excessCm3 / volume) + 1
      const units = Math.min(wanted, Math.floor(mayGo(resource, held)) - gone)
      if (units > 0) {
        discards.set(resource, gone + units)
        excessCm3 -= units * volume
      }
    }
  }
  const unreserved = (resource: string, held: number) => held - unitsOf(reserved, resource)
  drop((resource, held) => Math.min(unreserved(resource, held), unitsOf(spare, resource)))
  drop(unreserved)
  return discards
}
