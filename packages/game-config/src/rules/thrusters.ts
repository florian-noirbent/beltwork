import { buildingIssue, statAtLevel, type ReferenceRule } from './shared.js'

export const stationThrustersDefined: ReferenceRule = {
  name: 'station-thrusters-defined',
  description:
    'At most one building has operational_rules.thruster, and it scales its speed_stat, above 0 and never falling with the level (ADR-0020).',
  check(config) {
    const thrusters = config.buildings.buildings.flatMap((building, index) => {
      const thruster = building.operational_rules?.thruster
      return thruster === undefined ? [] : [{ building, index, thruster }]
    })
    return thrusters.flatMap(({ building, index, thruster }, position) => {
      const path = ['operational_rules', 'thruster']
      if (position > 0) {
        return [buildingIssue(index, path, 'only one building may move the station (ADR-0020)')]
      }
      const { speed_stat: stat } = thruster
      const scaling = building.level_scaling.find((entry) => entry.stat === stat)
      if (scaling === undefined) {
        return [
          buildingIssue(index, [...path, 'speed_stat'], `${stat} is not in its level_scaling`),
        ]
      }
      return scaling.base > 0 && statAtLevel(scaling, building.max_level) >= scaling.base
        ? []
        : [
            buildingIssue(
              index,
              [...path, 'speed_stat'],
              `${stat} must be above 0 at level 1 and not fall with the level`,
            ),
          ]
    })
  },
}
