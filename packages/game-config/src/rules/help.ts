import { FILE, freighterBuildings, resourceIds, type ReferenceRule } from './shared.js'

export const helpCratesFit: ReferenceRule = {
  name: 'help-crates-fit',
  description:
    'help.json has one crate entry for each station tier of buildings.json, each holds resources of resources.json, and the largest crate of any of them fits one freighter.',
  check(config) {
    const { crates, resources_per_crate: kinds } = config.help
    const resources = resourceIds(config)
    const values = new Map(
      config.resources.resources.map((resource) => [resource.id, resource.base_value_credits]),
    )
    const cargoUnits = freighterBuildings(config)[0]?.freighter.cargo_units
    const tiers = config.buildings.station_tiers.length
    const tierIssues =
      crates.length === tiers
        ? []
        : [
            {
              file: FILE.help,
              path: ['crates'],
              message: `has ${String(crates.length)} entries, and buildings.json has ${String(tiers)} station tiers`,
            },
          ]
    return [
      ...tierIssues,
      ...crates.flatMap((crate, index) => {
        const path = ['crates', index, 'resource_keys']
        const unknown = crate.resource_keys.flatMap((key, keyIndex) =>
          resources.check(key, FILE.help, [...path, keyIndex]),
        )
        // The cheapest goods take the most room.
        const share = crate.max_value_credits / kinds
        const units = crate.resource_keys
          .flatMap((key) => values.get(key) ?? [])
          .sort((left, right) => left - right)
          .slice(0, kinds)
          .reduce((sum, value) => sum + Math.max(1, Math.round(share / value)), 0)
        return cargoUnits === undefined || units <= cargoUnits
          ? unknown
          : [
              ...unknown,
              {
                file: FILE.help,
                path: ['crates', index, 'max_value_credits'],
                message: `a crate may hold ${String(units)} units, and a freighter carries ${String(cargoUnits)}`,
              },
            ]
      }),
    ]
  },
}
