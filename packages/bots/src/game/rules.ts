import {
  scannerRulesFromCatalog,
  stationRulesFromCatalog,
  tradeDockRulesFromCatalog,
  type FactoryBlueprint,
  type ScannerRules,
  type StationRules,
  type TradeDockRules,
} from '@beltwork/domain'
import type { BotPlayConfig, GameCatalog } from '@beltwork/game-config'

/** The game config in the shape the decisions of a bot read, built once per session. */
export interface GameRules {
  readonly catalog: GameCatalog
  /** The numbers of the fixed rules (`play` of `bots.json`). */
  readonly play: BotPlayConfig
  readonly station: StationRules
  readonly tradeDock: TradeDockRules
  readonly scanner: ScannerRules
  /** Reference value of one unit, in credits, by resource. */
  readonly values: ReadonlyMap<string, number>
  /** The factory building types, those that use the products of the others first. */
  readonly factoryTypes: readonly string[]
  /** The building that gives each station constraint, by what a station can lack. */
  readonly remedies: Readonly<Record<StationLack, string | null>>
}

/** What a station can lack that a building level gives. */
export type StationLack = 'power' | 'cooling' | 'storage' | 'factory_level'

/**
 * Reads the rules from the catalog.
 *
 * @param catalog The validated catalog.
 * @returns The rules.
 */
export function gameRules(catalog: GameCatalog): GameRules {
  const constraints = catalog.config.buildings.station_constraints
  const station = stationRulesFromCatalog(catalog)
  const scaling = (stat: string): string | null =>
    catalog.config.buildings.buildings.find((building) =>
      building.level_scaling.some((entry) => entry.stat === stat),
    )?.id ?? null
  return {
    catalog,
    play: catalog.config.bots.play,
    station,
    tradeDock: tradeDockRulesFromCatalog(catalog),
    scanner: scannerRulesFromCatalog(catalog),
    values: new Map(
      catalog.config.resources.resources.map((resource) => [
        resource.id,
        resource.base_value_credits,
      ]),
    ),
    factoryTypes: consumersFirst([...station.blueprints.values()]),
    remedies: {
      power: scaling(constraints.power_generation_stat),
      cooling: scaling(constraints.heat_dissipation_stat),
      storage: scaling(constraints.storage_capacity_stat),
      factory_level: scaling(constraints.factory_gate_stat),
    },
  }
}

/** Orders the factories so that one comes before those that make its inputs. */
function consumersFirst(blueprints: readonly FactoryBlueprint[]): string[] {
  const depthOf = (buildingType: string, above: ReadonlySet<string>): number => {
    const seen = new Set([...above, buildingType])
    const inputs = new Set(
      blueprints
        .filter((blueprint) => blueprint.buildingType === buildingType)
        .flatMap((blueprint) => blueprint.inputs.map((line) => line.resourceKey)),
    )
    const suppliers = blueprints.filter(
      (blueprint) =>
        !seen.has(blueprint.buildingType) &&
        blueprint.outputs.some((line) => inputs.has(line.resourceKey)),
    )
    return 1 + Math.max(0, ...suppliers.map((supplier) => depthOf(supplier.buildingType, seen)))
  }
  const types = [...new Set(blueprints.map((blueprint) => blueprint.buildingType))]
  return types
    .map((type) => ({ type, depth: depthOf(type, new Set()) }))
    .sort((left, right) => right.depth - left.depth)
    .map(({ type }) => type)
}
