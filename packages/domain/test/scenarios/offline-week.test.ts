import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  burnedResources,
  powerPermille,
  stationEfficiency,
  stationPowerBalance,
  stationRigsAway,
  type StationState,
} from '../../src/index.js'
import { HOUR_MS } from './constraints.js'
import { isStationDry, scenarioRules } from './first-hour.js'
import { OFFLINE_BLUEPRINT, playOfflineWeek } from './offline-week.js'

/**
 * The offline scenario of roadmap item `P4-08` on the repository's config (`gameconfig/`): a
 * station left alone for a week with a continuous job comes back with nothing lost, its reactor
 * on its baseline (decision D17), and one rig launch restores full power within one trip, for a
 * night of eight hours (the water target of the balancing pass, `P7-12`). The
 * scenario fails when the baseline is zero: the dry station cannot launch the rig that would bring
 * water home (ADR-0007, section 10).
 */

const catalog = await loadGameCatalog()
const config = catalog.config as GameConfig
const rules = scenarioRules(config).station
const week = playOfflineWeek(config)

/** A deep, mutable copy of the repository's config (plain JSON), for runs that change a value. */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(catalog.config)) as GameConfig
}

/** The refinery's job of a station. */
function refineryJob(station: StationState) {
  const job = station.buildings.find((building) => building.buildingType === 'refinery')?.job
  if (!job) {
    throw new Error('the refinery has no job')
  }
  return job
}

/** The reactor's `dry_power_kw` in a config, in whole watts. */
function baselineW(changed: GameConfig): number {
  const reactor = changed.buildings.buildings.find((building) => building.id === 'fusion_reactor')
  return (reactor?.operational_rules?.dry_power_kw ?? 0) * 1000
}

describe('offline week', () => {
  it('leaves with water in the tanks and a running job', () => {
    expect(isStationDry(week.left, rules)).toBe(false)
    expect(stationRigsAway(week.left)).toBe(0)
    expect(refineryJob(week.left)).toMatchObject({
      blueprintId: OFFLINE_BLUEPRINT,
      targetCycles: null,
      status: 'running',
    })
  })

  it('comes back after a week with nothing lost', () => {
    const { session, back } = week
    const job = refineryJob(back)
    const blueprint = rules.blueprints.get(OFFLINE_BLUEPRINT)
    if (!blueprint) {
      throw new Error(`the rules have no ${OFFLINE_BLUEPRINT}`)
    }
    // The job ran until its inputs were used up and waits for more: it is blocked, not gone.
    expect(job).toMatchObject({ status: 'blocked', blockedReason: 'missing_inputs' })
    expect(job.cyclesCompleted).toBeGreaterThan(0)
    // The refinery at level 1 has an efficiency of 1, so each cycle made whole units.
    expect(job.outputRemainders.size).toBe(0)

    // Every unit is accounted for: the cycles took their inputs and added their outputs, and the
    // reactor and life support burned the water. Nothing else changed.
    const expected = new Map(session.inventory as ReadonlyMap<string, number>)
    for (const input of blueprint.inputs) {
      expected.set(
        input.resourceKey,
        (expected.get(input.resourceKey) ?? 0) - input.amount * job.cyclesCompleted,
      )
    }
    for (const output of blueprint.outputs) {
      expected.set(
        output.resourceKey,
        (expected.get(output.resourceKey) ?? 0) + output.amount * job.cyclesCompleted,
      )
    }
    for (const burned of burnedResources(session, rules)) {
      expected.set(burned.resourceKey, 0)
    }
    const withoutZeros = (inventory: ReadonlyMap<string, number>) =>
      new Map([...inventory].filter(([, amount]) => amount !== 0))
    expect(withoutZeros(back.inventory)).toEqual(withoutZeros(expected))
    expect(back.consumptionRemainders.size).toBe(0)

    // The buildings, the credits and the rigs are as the player left them.
    const layout = (station: StationState) =>
      station.buildings.map(({ id, buildingType, slotIndex, level, upgrade }) => ({
        id,
        buildingType,
        slotIndex,
        level,
        upgrade,
      }))
    expect(layout(back)).toEqual(layout(session))
    expect([back.walletCredits, back.transitCredits]).toEqual([
      session.walletCredits,
      session.transitCredits,
    ])
    expect(stationRigsAway(back)).toBe(0)
  })

  it('comes back to a reactor on its baseline', () => {
    expect(isStationDry(week.back, rules)).toBe(true)
    expect(stationPowerBalance(week.back, rules).generationW).toBe(baselineW(config))
    expect(stationEfficiency(week.back, rules)).toMatchObject({
      lifeSupportDry: true,
      stationPermille: rules.efficiencyFloorPermille,
    })
  })

  it('restores full power within one rig trip, for at least eight hours', () => {
    const { trip, left } = week
    if (!trip.ok) {
      throw new Error(`the dry station refuses the launch: ${trip.refusal}`)
    }
    const balance = stationPowerBalance(trip.station, rules)

    expect(isStationDry(trip.station, rules)).toBe(false)
    expect(balance.generationW).toBe(stationPowerBalance(left, rules).generationW)
    expect(powerPermille(balance)).toBe(1000)
    expect(stationEfficiency(trip.station, rules)).toMatchObject({
      lifeSupportDry: false,
      stationPermille: 1000,
    })
    // The load's water lasts at least eight hours (constraints.test.ts).
    const [water] = burnedResources(trip.station, rules)
    expect(water?.dryAt ?? 0).toBeGreaterThanOrEqual(trip.station.lastSimulatedAt + 8 * HOUR_MS)
  })

  it('fails with the burn rates of before the constraint pass: the load lasts under twenty minutes', () => {
    // 0.05 water per second in the reactor and 0.03 in life support: 90 water last 18.75 minutes.
    const changed = configCopy()
    for (const [buildingId, rate] of Object.entries({ fusion_reactor: 0.05, life_support: 0.03 })) {
      const building = changed.buildings.buildings.find((candidate) => candidate.id === buildingId)
      if (!building?.operational_rules?.consumes_per_sec) {
        throw new Error(`${buildingId} burns nothing`)
      }
      building.operational_rules.consumes_per_sec = { water: rate }
    }

    const { trip } = playOfflineWeek(changed)
    if (!trip.ok) {
      throw new Error(`the dry station refuses the launch: ${trip.refusal}`)
    }

    const [water] = burnedResources(trip.station, scenarioRules(changed).station)
    expect(water?.dryAt).toBe(trip.station.lastSimulatedAt + 1_125_000)
    expect(water?.dryAt ?? Infinity).toBeLessThan(trip.station.lastSimulatedAt + 8 * HOUR_MS)
  })

  it('fails with the radiators of before the constraint pass: the trip restores power, not full speed', () => {
    // 3.6 heat units per second at level 1: the refinery is slowed by heat once the rig is home.
    const changed = configCopy()
    const radiators = changed.buildings.buildings.find((building) => building.id === 'radiators')
    const scaling = radiators?.level_scaling[0]
    if (scaling?.stat !== 'heat_dissipation_hps') {
      throw new Error('the radiators have no dissipation stat')
    }
    scaling.base = 3.6

    const { trip } = playOfflineWeek(changed)
    if (!trip.ok) {
      throw new Error(`the dry station refuses the launch: ${trip.refusal}`)
    }

    const efficiency = stationEfficiency(trip.station, scenarioRules(changed).station)
    expect(efficiency.powerPermille).toBe(1000)
    expect(efficiency.stationPermille).toBeLessThan(1000)
  })

  it('fails when the baseline is zero: the dry station cannot launch the rig', () => {
    const changed = configCopy()
    const reactor = changed.buildings.buildings.find((building) => building.id === 'fusion_reactor')
    if (!reactor?.operational_rules) {
      throw new Error('the config has no reactor rules')
    }
    reactor.operational_rules.dry_power_kw = 0

    const zero = playOfflineWeek(changed)

    expect(stationPowerBalance(zero.back, scenarioRules(changed).station).generationW).toBe(0)
    expect(zero.trip).toEqual({ ok: false, refusal: 'insufficient_power' })
  })
})
