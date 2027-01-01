import type { GameCatalog } from '@beltwork/game-config'

function amounts(entries: Iterable<readonly [string, number]>): string {
  return [...entries].map(([resource, amount]) => `${String(amount)} ${resource}`).join(', ')
}

function percent(share: number): string {
  return `${String(Math.round(share * 1000) / 10)}%`
}

/**
 * Written from the catalog, so that it never tells a bot an old number. Every call gets the same
 * bytes, which a provider can cache.
 */
export function gameDocumentation(catalog: GameCatalog): string {
  const { asteroids, blueprints, buildings, contracts, hubs, resources } = catalog.config
  const constraints = buildings.station_constraints
  return [
    '# Beltwork, the game',
    'Each player runs a space station in the asteroid belt of a shared map: it mines asteroids with rigs, makes components in factories, trades with hubs by freighter and delivers to weekly contracts. Everything takes real time and goes on while the player is away.',
    '',
    '## Rules',
    '- A station has one building of each type. Only one construction or upgrade runs at a time. It costs goods from the inventory, never credits.',
    '- A rig flies to a scanned asteroid in scanner range, mines a full load and flies home. Asteroids run out and new ones appear.',
    '- Buildings burn water, draw power and make heat. With too little power, too little cooling or no water, factories slow down, at worst to ' +
      `${percent(constraints.efficiency_floor)} of their speed. Over the storage capacity no rig launches and no factory cycle starts.`,
    '- A factory level may not be above what the life support level allows.',
    `- A freighter makes one trip to a hub and back. It can sell on the way out and carry purchases home. Sales pay a commission of at least ${percent(hubs.min_commission_rate)}, lower with a higher Trade Dock.`,
    '- A hub price falls as its stock grows, so every sale lowers the price and every purchase raises it.',
    `- The Aldrin Cycler crosses the map every week, Monday to Monday UTC. Each week has one contract, and the issuers take turns. Players deliver its goods to the cycler together: the contract takes a fixed demand at a fixed reward per unit, first come first served. Every credit the contract pays also earns a point of reputation with Mars or the Moon, which counts on the leaderboard, and the top contributors get a bonus at the end of the week. A station needs a Trade Dock at level ${String(contracts.min_trade_dock_level)} to deliver.`,
    `- A player can ask for a help crate, a few goods that one other player sends whole with a freighter, at most ${String(catalog.config.help.requests_per_day)} times a day. A request expires after ${String(catalog.config.help.request_open_hours)} hours. Sending help earns belt reputation, which counts on the leaderboard.`,
    '',
    '## Resources (id: reference value in credits)',
    resources.resources
      .map((resource) => `${resource.id}: ${String(resource.base_value_credits)}`)
      .join('; '),
    '',
    '## Buildings (id: what it does; maximum level; cost of level 1, times the factor per level; build time of level 1, times the factor per level; requirements)',
    ...buildings.buildings
      .filter((building) => building.enabled)
      .map((building) => {
        const stats = building.level_scaling
          .map((scaling) => {
            const growth = Object.entries(scaling)
              .filter(([key]) => !['stat', 'base', 'semantics'].includes(key))
              .map(([key, value]) => `${key} ${String(value)}`)
              .join(' ')
            return `${scaling.stat} ${String(scaling.base)} (${growth})`
          })
          .join(', ')
        const extras = [
          ...(building.level_extra_costs ?? []).map(
            (extra) =>
              `from level ${String(extra.from_level)} also ${amounts(Object.entries(extra.cost))} x${String(extra.cost_multiplier_per_level)}`,
          ),
          ...(building.stat_increase_costs ?? []).map(
            (extra) =>
              `each level that raises ${extra.stat} also ${amounts(Object.entries(extra.cost))} x${String(extra.cost_multiplier_per_increase)} each time`,
          ),
        ]
        return `- ${[
          `${building.id}: ${building.description} ${stats}`,
          `max ${String(building.max_level)}`,
          `${amounts(Object.entries(building.base_build_cost))} x${String(building.upgrade_curve.cost_multiplier_per_level)}`,
          ...extras,
          `${String(building.base_build_time_sec)} s x${String(building.upgrade_curve.time_multiplier_per_level)}`,
          ...(building.unlock_prereqs.buildings_required.length > 0
            ? [`needs ${building.unlock_prereqs.buildings_required.join(', ')}`]
            : []),
          ...(building.upgrade_prereqs ?? []).map(
            (prereq) =>
              `from level ${String(prereq.from_level)} needs ${prereq.buildings_required.join(', ')}`,
          ),
        ].join('; ')}`
      }),
    '',
    '## Blueprints (one cycle at level 1)',
    ...blueprints.blueprints.map(
      (blueprint) =>
        `- ${blueprint.building_id} level ${String(blueprint.unlock_prereqs.building_level_min)}: ` +
        `${amounts(blueprint.inputs.map((line) => [line.resource_id, line.amount]))} -> ` +
        `${amounts(blueprint.outputs.map((line) => [line.resource_id, line.amount]))} in ${String(blueprint.base_duration_sec)} s`,
    ),
    '',
    '## Asteroids (share of each resource in a load)',
    ...asteroids.asteroid_templates.map(
      (template) =>
        `- ${template.name}: ${Object.entries(template.composition)
          .map(([resource, share]) => `${percent(share)} ${resource}`)
          .join(', ')}`,
    ),
    '',
    '## Hubs (usual price of each good)',
    ...hubs.hubs.map(
      (hub) =>
        `- ${hub.id} (${hub.name}): ${hub.commodities
          .map((commodity) => `${commodity.resource_id} ${String(commodity.base_price)}`)
          .join(', ')}`,
    ),
    '',
    '## Weekly contracts, one a week in turn',
    contracts.issuers
      .flatMap((issuer) =>
        issuer.templates.map((template) => `${template.resource_id} for ${issuer.hub_id}`),
      )
      .join('; '),
  ].join('\n')
}
