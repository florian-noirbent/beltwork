import type { GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import { buildingIssue, buildingsScaling, factoryIds, type ReferenceRule } from './shared.js'

/**
 * The power role of a building (ADR-0007, section 2). It decides the draw, the generation and the
 * active heat of the building.
 *
 * - `factory`: some blueprint of `blueprints.json` runs in it.
 * - `rig_dock`: it has `operational_rules.rig`.
 * - `generator`: it scales the stat that `station_constraints.power_generation_stat` names.
 * - `thruster`: it has `operational_rules.thruster`.
 */
export type BuildingPowerRole = 'factory' | 'rig_dock' | 'generator' | 'thruster'

/**
 * The power roles of each building of `buildings.json`, in the order of the file. A valid config
 * gives a building at most one (`building-power-keys-match-role`).
 */
export function buildingPowerRoles(config: GameConfig): BuildingPowerRole[][] {
  const factories = factoryIds(config)
  const generationStat = config.buildings.station_constraints.power_generation_stat
  return config.buildings.buildings.map((building) => {
    const roles: BuildingPowerRole[] = []
    if (factories.has(building.id)) {
      roles.push('factory')
    }
    if (building.operational_rules?.rig !== undefined) {
      roles.push('rig_dock')
    }
    if (building.level_scaling.some((scaling) => scaling.stat === generationStat)) {
      roles.push('generator')
    }
    if (building.operational_rules?.thruster !== undefined) {
      roles.push('thruster')
    }
    return roles
  })
}

/** A power in kW as whole watts, rounded as the domain rounds it (ADR-0007, section 3). */
function wholeWatts(kilowatts: number): number {
  return Math.round(kilowatts * 1000)
}

function roleName(role: BuildingPowerRole | undefined): string {
  return role === undefined ? 'a building without a power role' : `a ${role}`
}

/** One issue per key of `section` that is present when its role has none, or the reverse. */
function roleKeyIssues(
  index: number,
  section: 'power_rules' | 'heat_rules',
  role: BuildingPowerRole | undefined,
  keys: readonly { key: string; value: number | undefined; expected: boolean }[],
): GameConfigIssue[] {
  return keys
    .filter(({ value, expected }) => (value !== undefined) !== expected)
    .map(({ key, expected }) =>
      buildingIssue(
        index,
        [section, key],
        `${roleName(role)} ${expected ? 'needs' : 'has no'} ${key} (ADR-0007, section 11)`,
      ),
    )
}

export const buildingPowerKeysMatchRole: ReferenceRule = {
  name: 'building-power-keys-match-role',
  description:
    'Every building has at most one power role and exactly the power keys of that role: a factory has active_kw_scale_per_level and no active_kw, a rig dock has both and active_kw_per_rig, and a generator or any other building has none of them; only a generator has dry_power_kw.',
  check(config) {
    const rolesByIndex = buildingPowerRoles(config)
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const roles = rolesByIndex[index] ?? []
      if (roles.length > 1) {
        return [
          buildingIssue(
            index,
            [],
            `has more than one power role (${roles.join(', ')}), so its draw is not defined`,
          ),
        ]
      }
      const role = roles[0]
      const { active_kw, active_kw_per_rig, active_kw_scale_per_level } = building.power_rules
      const issues = roleKeyIssues(index, 'power_rules', role, [
        { key: 'active_kw', value: active_kw, expected: role === 'rig_dock' },
        { key: 'active_kw_per_rig', value: active_kw_per_rig, expected: role === 'rig_dock' },
        {
          key: 'active_kw_scale_per_level',
          value: active_kw_scale_per_level,
          expected: role === 'rig_dock' || role === 'factory',
        },
      ])
      const hasBaseline = building.operational_rules?.dry_power_kw !== undefined
      if (hasBaseline !== (role === 'generator')) {
        issues.push(
          buildingIssue(
            index,
            ['operational_rules', 'dry_power_kw'],
            hasBaseline
              ? `only a generator has dry_power_kw, and this is ${roleName(role)}`
              : 'a generator needs dry_power_kw, the power it gives without what it consumes (D17)',
          ),
        )
      }
      return issues
    })
  },
}

export const buildingHeatKeysMatchRole: ReferenceRule = {
  name: 'building-heat-keys-match-role',
  description:
    'Every building has exactly the heat keys of its role: a factory has active_hps_scale_per_level and no active_hps, a rig dock, a generator and the thrusters have both, and any other building has neither.',
  check(config) {
    const rolesByIndex = buildingPowerRoles(config)
    return config.buildings.buildings.flatMap((building, index) => {
      const roles = rolesByIndex[index] ?? []
      if (roles.length > 1) {
        // building-power-keys-match-role reports a building with more than one role.
        return []
      }
      const role = roles[0]
      const { active_hps, active_hps_scale_per_level } = building.heat_rules
      return roleKeyIssues(index, 'heat_rules', role, [
        {
          key: 'active_hps',
          value: active_hps,
          expected: role === 'rig_dock' || role === 'generator' || role === 'thruster',
        },
        {
          key: 'active_hps_scale_per_level',
          value: active_hps_scale_per_level,
          expected: role !== undefined,
        },
      ])
    })
  },
}

export const generatorsConsumeAboveBaseline: ReferenceRule = {
  name: 'generators-consume-above-baseline',
  description:
    'Every generator consumes a resource, and its generation stat at level 1 is at least its dry_power_kw, so water never lowers its output.',
  check(config) {
    const generationStat = config.buildings.station_constraints.power_generation_stat
    return buildingsScaling(config, generationStat).flatMap(({ building, index, scaling }) => {
      const issues: GameConfigIssue[] = []
      if (Object.keys(building.operational_rules?.consumes_per_sec ?? {}).length === 0) {
        issues.push(
          buildingIssue(
            index,
            ['operational_rules', 'consumes_per_sec'],
            `scales ${generationStat}, so it is a generator and must consume a resource`,
          ),
        )
      }
      const baseline = building.operational_rules?.dry_power_kw
      if (baseline !== undefined && wholeWatts(scaling.base) < wholeWatts(baseline)) {
        issues.push(
          buildingIssue(
            index,
            ['operational_rules', 'dry_power_kw'],
            `is ${String(baseline)} kW, above the ${String(scaling.base)} kW of ${generationStat} at level 1`,
          ),
        )
      }
      return issues
    })
  },
}

/**
 * The largest essential demand that one rig away can cause, in whole watts (ADR-0007, section 10):
 * the idle draw of every building that is neither a factory nor a rig dock, plus the active draw of
 * every rig dock with one rig away, at the level at which it draws most.
 */
export function largestEssentialDemandWatts(config: GameConfig): number {
  const rolesByIndex = buildingPowerRoles(config)
  return config.buildings.buildings.reduce((sum, building, index) => {
    const roles = rolesByIndex[index] ?? []
    if (roles.includes('factory')) {
      return sum
    }
    const { idle_kw, active_kw, active_kw_per_rig, active_kw_scale_per_level } =
      building.power_rules
    if (roles.includes('rig_dock')) {
      // The draw is monotonic in the level, so it is largest at level 1 or at the maximum level.
      const scale = Math.max(1, (active_kw_scale_per_level ?? 1) ** (building.max_level - 1))
      const oneRigAwayKw = (active_kw ?? 0) + (active_kw_per_rig ?? 0)
      return sum + wholeWatts(oneRigAwayKw * scale)
    }
    return sum + wholeWatts(idle_kw)
  }, 0)
}

export const launchBaselineCoversEssentialDemand: ReferenceRule = {
  name: 'launch-baseline-covers-essential-demand',
  description:
    'While station_constraints.launch_power_check is true, the dry_power_kw of every generator covers the largest essential demand that one rig away can cause, so power never keeps a dry station from launching a rig.',
  check(config) {
    if (!config.buildings.station_constraints.launch_power_check) {
      return []
    }
    const demand = largestEssentialDemandWatts(config)
    return config.buildings.buildings.flatMap((building, index) => {
      const baseline = building.operational_rules?.dry_power_kw
      if (baseline === undefined || wholeWatts(baseline) >= demand) {
        return []
      }
      return [
        buildingIssue(
          index,
          ['operational_rules', 'dry_power_kw'],
          `is ${String(wholeWatts(baseline))} W, below the ${String(demand)} W that the buildings other than the factories draw with a rig away and each rig dock at the level of its largest draw, while station_constraints.launch_power_check is true (ADR-0007, section 10)`,
        ),
      ]
    })
  },
}
