import type { ContractResponse } from '@beltwork/contracts'
import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import type { BuildStep } from './build.js'
import { absenceCycles, outputOf, producerOf, type Need } from './demand.js'
import type { GameRules } from './rules.js'
import type { Units } from './units.js'
import type { GameView } from './view.js'

/** It keeps the reactor and life support running. */
export const WATER = 'water'

const HOUR_MS = 3_600_000

export function openContracts(view: GameView, strategy: BotStrategy): ContractResponse[] {
  const { contracts } = view
  const lastDeliveryAt = contracts?.station?.last_delivery_at ?? null
  if (
    contracts === null ||
    !contracts.week.current ||
    !contracts.delivery_gate.station_may_deliver ||
    lastDeliveryAt === null ||
    Date.parse(lastDeliveryAt) <= view.at
  ) {
    return []
  }
  return contracts.contracts.filter(
    (contract) =>
      strategy.deliver.includes(contract.resource_id) &&
      contract.committed_units < contract.demand_units,
  )
}

/** The last instant for a delivery comes before the bot is likely back. */
export function isLastDeliveryChance(view: GameView, rules: GameRules): boolean {
  const lastDeliveryAt = view.contracts?.station?.last_delivery_at ?? null
  return (
    lastDeliveryAt !== null &&
    Date.parse(lastDeliveryAt) - view.at < rules.play.absence_hours * HOUR_MS
  )
}

/** The most important first. */
export function stationNeeds(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  strategy: BotStrategy,
  step: BuildStep | null,
): Need[] {
  const contracts = openContracts(view, strategy)
  return [
    ...(step?.cost ?? []),
    [WATER, profile.water_reserve_units],
    ...contracts.map(({ resource_id, demand_units, committed_units }): Need => {
      const share = absenceUnits(view, rules, resource_id) / contracts.length
      return [resource_id, Math.min(Math.floor(share), demand_units - committed_units)]
    }),
    ...strategy.produce.map(({ resource, units }): Need => [resource, units]),
  ]
}

/** Zero without a building that makes it. */
function absenceUnits(view: GameView, rules: GameRules, resource: string): number {
  const blueprint = producerOf(view, rules, resource)
  return blueprint === null
    ? 0
    : absenceCycles(view, rules, blueprint) * outputOf(blueprint, resource)
}

export function reservedUnits(profile: BotProfileConfig, step: BuildStep | null): Units {
  const reserved = new Map(step?.cost ?? [])
  reserved.set(WATER, (reserved.get(WATER) ?? 0) + profile.water_reserve_units)
  return reserved
}
