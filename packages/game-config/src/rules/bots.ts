import {
  buildingIds,
  buildingsById,
  FILE,
  IdSet,
  resourceIds,
  type ReferenceRule,
} from './shared.js'

/** The lists of a bot strategy whose entries name a resource in `resource`. */
const BOT_STRATEGY_RESOURCE_LINES = ['produce', 'sell', 'buy'] as const

export const botStrategiesExist: ReferenceRule = {
  name: 'bot-strategies-exist',
  description:
    'Every default strategy in bots.json names known buildings, at levels they can reach, known resources, and the resources of contracts to deliver.',
  check(config) {
    const resources = resourceIds(config)
    const knownBuildings = buildingIds(config)
    const buildings = buildingsById(config)
    const contractResources = new IdSet(
      'contract resource',
      FILE.contracts,
      config.contracts.issuers.flatMap((issuer) =>
        issuer.templates.map((template) => template.resource_id),
      ),
    )
    return Object.entries(config.bots.default_strategies).flatMap(([archetype, strategy]) => {
      const strategyPath = ['default_strategies', archetype]
      const checkList = (ids: IdSet, list: string, entries: readonly string[]) =>
        entries.flatMap((id, index) => ids.check(id, FILE.bots, [...strategyPath, list, index]))
      return [
        ...strategy.build.flatMap(({ building: buildingId, level }, index) => {
          const path = [...strategyPath, 'build', index]
          const building = buildings.get(buildingId)
          if (building === undefined) {
            return knownBuildings.check(buildingId, FILE.bots, [...path, 'building'])
          }
          return level > building.max_level
            ? [
                {
                  file: FILE.bots,
                  path: [...path, 'level'],
                  message: `level ${level} is above the maximum ${building.max_level}`,
                },
              ]
            : []
        }),
        ...BOT_STRATEGY_RESOURCE_LINES.flatMap((list) =>
          checkList(
            resources,
            list,
            strategy[list].map((line) => line.resource),
          ),
        ),
        ...checkList(resources, 'mine', strategy.mine),
        ...checkList(contractResources, 'deliver', strategy.deliver),
      ]
    })
  },
}
