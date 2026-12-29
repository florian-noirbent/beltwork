import type { GameConfigIssue } from '../issues.js'
import type { LevelScaling } from '../schemas/buildings.js'
import { cyclerPathExtremes } from '../schemas/contracts.js'
import {
  buildingIssue,
  FILE,
  freighterBuildings,
  statAtLevel,
  type ReferenceRule,
} from './shared.js'

export const tradeDockDefined: ReferenceRule = {
  name: 'trade-dock-defined',
  description:
    'Exactly one building has operational_rules.freighter: the Trade Dock, which a station needs to trade (ADR-0009, section 7).',
  check(config) {
    const [first, ...others] = freighterBuildings(config)
    if (first === undefined) {
      return [
        {
          file: FILE.buildings,
          path: ['buildings'],
          message:
            'no building has operational_rules.freighter, so no station could trade (ADR-0009, section 7)',
        },
      ]
    }
    return others.map(({ index }) =>
      buildingIssue(
        index,
        ['operational_rules', 'freighter'],
        `has a freighter, as "${first.building.id}" has: the Trade Dock must be one building`,
      ),
    )
  },
}

export const tradeDockScalesItsStats: ReferenceRule = {
  name: 'trade-dock-scales-its-stats',
  description:
    'The Trade Dock, and no other building, scales the stats that hubs.json names: freighter_slot_stat in the stepped form with at least one freighter at level 1, and commission_rate_stat with a rate in [0, 1) at every level that never rises with the level.',
  check(config) {
    const { freighter_slot_stat: slotStat, commission_rate_stat: commissionStat } = config.hubs
    if (slotStat === commissionStat) {
      // One stat cannot be both, and checking it as either would only repeat this issue.
      return [
        {
          file: FILE.hubs,
          path: ['commission_rate_stat'],
          message: `names the same stat as freighter_slot_stat ("${slotStat}")`,
        },
      ]
    }
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const slots = building.level_scaling.find((scaling) => scaling.stat === slotStat)
      const commission = building.level_scaling.find((scaling) => scaling.stat === commissionStat)
      const problems =
        building.operational_rules?.freighter === undefined
          ? [slots, commission]
              .filter((scaling) => scaling !== undefined)
              .map(
                ({ stat }) =>
                  `scales "${stat}", a Trade Dock stat of hubs.json, but has no freighter`,
              )
          : [
              freighterSlotProblem(slots, slotStat),
              commissionRateProblem(commission, commissionStat, building.max_level),
            ].filter((problem) => problem !== undefined)
      return problems.map((problem) => buildingIssue(index, ['level_scaling'], problem))
    })
  },
}

function freighterSlotProblem(slots: LevelScaling | undefined, stat: string): string | undefined {
  if (slots === undefined || !('per_level_add_every_n_levels' in slots)) {
    return `needs "${stat}" (hubs.json freighter_slot_stat) in the stepped form, since it counts freighters`
  }
  if (slots.base < 1) {
    return `"${stat}" is ${String(slots.base)} at level 1, so a station with a Trade Dock would have no freighter`
  }
  return undefined
}

function commissionRateProblem(
  commission: LevelScaling | undefined,
  stat: string,
  maxLevel: number,
): string | undefined {
  if (commission === undefined) {
    return `needs "${stat}" (hubs.json commission_rate_stat), the commission rate on sales`
  }
  // A stepped stat adds a whole number of at least 1, so it always rises.
  const rises =
    'per_level_add_every_n_levels' in commission ||
    ('per_level_multiplier' in commission && commission.per_level_multiplier > 1) ||
    ('per_level_add' in commission &&
      (commission.per_level_add > 0 || commission.per_level_add_growth !== undefined))
  if (rises) {
    return `"${stat}" rises with the level, and a higher Trade Dock level must never raise the commission (ADR-0009, section 7)`
  }
  const lowest = statAtLevel(commission, maxLevel)
  if (!(commission.base >= 0 && commission.base < 1 && lowest >= 0)) {
    return `"${stat}" runs from ${String(commission.base)} at level 1 to ${String(lowest)} at level ${String(maxLevel)}, outside [0, 1)`
  }
  return undefined
}

export const freighterOutrunsCycler: ReferenceRule = {
  name: 'freighter-outruns-cycler',
  description:
    'The freighter of the Trade Dock is faster than the fastest cycler the map of map.json and the edge margin of contracts.json allow, so that a freighter always meets the cycler (ADR-0011, section 7).',
  check(config) {
    const { highestSpeedUnitsPerMin } = cyclerPathExtremes(
      config.map.world_bounds,
      config.contracts.cycler.edge_margin_permille,
    )
    return freighterBuildings(config)
      .filter(({ freighter }) => !(freighter.move_speed_units_per_min > highestSpeedUnitsPerMin))
      .map(({ index, freighter }) =>
        buildingIssue(
          index,
          ['operational_rules', 'freighter', 'move_speed_units_per_min'],
          `${String(freighter.move_speed_units_per_min)} units per minute is not faster than the fastest cycler, ${highestSpeedUnitsPerMin.toFixed(4)} units per minute on the map of ${FILE.map}, so a freighter could never meet it`,
        ),
      )
  },
}
