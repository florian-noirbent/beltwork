import { describe, expect, it } from 'vitest'
import {
  netWorthCalculator,
  stationNetWorthHoldings,
  type NetWorthValuation,
} from '../../net-worth/net-worth.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import { nextWakeAt } from '../wake.js'
import { simulateStation } from '../simulate.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import {
  cancelRunningConstruction,
  cancelWaitingConstruction,
  orderBuild,
  orderUpgrade,
} from './order-construction.js'

/** In the test rules, level `n` of every building costs `10 * 2 ^ (n - 1)` metals and takes `2 ^ (n - 1)` minutes. */
const MINUTE = 60_000
const AT = 1_000_000
/** The first minute of a job that starts during VIP. */
const VIP_MINUTE = MINUTE / rules.vip.buildSpeedMultiplier

function building(
  buildingType: string,
  slotIndex: number,
  level: number,
  finishAt: number | null = null,
): StationBuildingState {
  return {
    id: `b-${buildingType}`,
    buildingType,
    slotIndex,
    level,
    upgrade: finishAt === null ? null : { startedAt: AT - 1, finishAt },
    job: null,
  }
}

/** Storage upgrades to level 2 for one more minute. */
const vip: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [building('storage', 1, 1, AT + MINUTE)],
  waitingBuilds: [],
  inventory: quantityMap([['metals', 1_000]]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: AT + 1,
}

type Result =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: { readonly code: string } }

function build(state: StationState, buildingType: string, slotIndex: number, queue = false) {
  const definition = rules.construction.get(buildingType)
  if (definition === undefined) {
    throw new Error(`the test rules have no ${buildingType}`)
  }
  return orderBuild(
    state,
    AT,
    { id: `b-${buildingType}`, buildingType, slotIndex, definition, queue },
    rules,
  )
}

function upgrade(state: StationState, buildingId: string, queue = false) {
  return orderUpgrade(
    state,
    AT,
    { jobId: `job-${String(state.waitingBuilds.length)}`, buildingId, queue },
    rules,
  )
}

function accepted(result: Result): StationState {
  if (!result.ok) {
    throw new Error(`refused with ${result.refusal.code}`)
  }
  assertStationState(result.state)
  return result.state
}

function refusalCode(result: Result): string | null {
  return result.ok ? null : result.refusal.code
}

describe('the construction queue', () => {
  it('takes the cost at once and starts each job when the one before it ends', () => {
    const queued = accepted(upgrade(accepted(build(vip, 'life_support', 2)), 'b-storage'))

    expect(queued.waitingBuilds).toEqual([
      {
        id: 'b-life_support',
        buildingId: 'b-life_support',
        buildingType: 'life_support',
        slotIndex: 2,
        level: 1,
      },
      { id: 'job-1', buildingId: 'b-storage', buildingType: 'storage', slotIndex: 1, level: 3 },
    ])
    expect(queued.inventory.get('metals')).toBe(1_000 - 10 - 40)
    expect(queued.buildings).toBe(vip.buildings)
    expect(nextWakeAt({ ...queued, vipUntil: null }, rules)).toBe(AT + MINUTE)

    // The VIP time is over by then: a queued job still starts.
    const after = simulateStation(queued, AT, AT + 10 * MINUTE, rules)
    expect(after.journal.filter(({ kind }) => kind.startsWith('building_'))).toMatchObject([
      { kind: 'building_upgrade_completed', occurredAt: AT + MINUTE, level: 2 },
      { kind: 'building_construction_completed', occurredAt: AT + 2 * MINUTE },
      { kind: 'building_upgrade_completed', occurredAt: AT + 6 * MINUTE, level: 3 },
    ])
    expect(after.state.waitingBuilds).toEqual([])
    const between = simulateStation(queued, AT, AT + MINUTE, rules).state
    expect(between.buildings[1]).toMatchObject({
      level: 0,
      upgrade: { startedAt: AT + MINUTE, finishAt: AT + 2 * MINUTE },
    })
    expect(between.waitingBuilds).toHaveLength(1)
    expect(nextWakeAt(between, rules)).toBe(AT + 2 * MINUTE)
  })

  it('checks a job against the station as it will be once the jobs before it are done', () => {
    // The refinery needs life support, and its level 2 the gate of life support at level 1.
    expect(refusalCode(build(vip, 'refinery', 3))).toBe('prerequisite_not_met')
    const withLifeSupport = accepted(build(vip, 'life_support', 2))
    const withRefinery = accepted(build(withLifeSupport, 'refinery', 3))
    expect(refusalCode(upgrade(withRefinery, 'b-refinery'))).toBe('life_support_level_too_low')
  })

  it('reserves the slot and the type of a queued construction, and refuses a full queue', () => {
    const one = accepted(build(vip, 'life_support', 2))
    expect(refusalCode(build(one, 'life_support', 3))).toBe('building_type_already_exists')
    expect(refusalCode(build(one, 'radiators', 2))).toBe('slot_occupied')
    const two = accepted(build(one, 'radiators', 3))
    expect(refusalCode(upgrade(two, 'b-storage'))).toBe('construction_queue_full')
    expect(refusalCode(upgrade({ ...vip, inventory: new Map() }, 'b-storage'))).toBe(
      'insufficient_resources',
    )
    expect(refusalCode(upgrade(vip, 'b-unknown'))).toBe('building_not_found')
  })

  it('starts at once when no job runs', () => {
    const idle = { ...vip, buildings: [building('storage', 1, 1)] }
    const started = accepted(upgrade(idle, 'b-storage', true))
    expect(started.waitingBuilds).toEqual([])
    expect(started.buildings[0]?.upgrade).toEqual({ startedAt: AT, finishAt: AT + 2 * VIP_MINUTE })
  })

  it('refuses without VIP as before, and names it only to a player who asks to queue', () => {
    for (const vipUntil of [null, AT]) {
      const station = { ...vip, vipUntil }
      expect(refusalCode(build(station, 'life_support', 2))).toBe('construction_queue_full')
      expect(refusalCode(upgrade(station, 'b-storage'))).toBe('building_already_upgrading')
      expect(refusalCode(build(station, 'life_support', 2, true))).toBe('vip_required')
      expect(refusalCode(upgrade(station, 'b-storage', true))).toBe('vip_required')
      expect(refusalCode(build(station, 'refinery', 2, true))).toBe('prerequisite_not_met')
    }
  })

  it('gives the full cost of a cancelled job back, unless a later job needs its level', () => {
    const queued = accepted(build(accepted(build(vip, 'life_support', 2)), 'refinery', 3))
    expect(refusalCode(cancelWaitingConstruction(queued, 'b-life_support', rules))).toBe(
      'needed_by_queue',
    )
    expect(refusalCode(cancelWaitingConstruction(queued, 'b-storage', rules))).toBe(
      'queue_item_not_found',
    )
    const withoutRefinery = accepted(cancelWaitingConstruction(queued, 'b-refinery', rules))
    const without = accepted(cancelWaitingConstruction(withoutRefinery, 'b-life_support', rules))
    expect(without).toEqual(vip)
  })

  it('starts the next job when the running one is cancelled, unless a waiting one needs it', () => {
    const independent = accepted(build(vip, 'life_support', 2))
    const next = accepted(cancelRunningConstruction(independent, AT, 'b-storage', rules))
    expect(next.buildings).toEqual([
      building('storage', 1, 1),
      {
        ...building('life_support', 2, 0),
        upgrade: { startedAt: AT, finishAt: AT + VIP_MINUTE },
      },
    ])
    expect(next.waitingBuilds).toEqual([])
    expect(next.inventory.get('metals')).toBe(1_000 + 20 - 10)

    const chained = accepted(upgrade(vip, 'b-storage'))
    expect(refusalCode(cancelRunningConstruction(chained, AT, 'b-storage', rules))).toBe(
      'needed_by_queue',
    )
  })

  it('drops a job whose building the config no longer has', () => {
    const queued = accepted(build(vip, 'radiators', 2))
    const construction = new Map(rules.construction)
    construction.delete('radiators')
    const after = simulateStation(queued, AT, AT + MINUTE, { ...rules, construction }).state
    expect(after.waitingBuilds).toEqual([])
    expect(after.buildings).toHaveLength(1)
  })

  it('never changes the net worth: not when a job is queued, starts, ends or is cancelled', () => {
    const valuation: NetWorthValuation = {
      resourceValues: new Map([['metals', 3]]),
      buildingCurves: rules.construction,
    }
    const total = (state: StationState) =>
      netWorthCalculator(valuation)(stationNetWorthHoldings(state)).totalCredits
    const queued = accepted(upgrade(accepted(build(vip, 'life_support', 2)), 'b-storage'))
    const before = total(vip)

    expect(total(queued)).toBe(before)
    for (const minutes of [1, 2, 6]) {
      expect(total(simulateStation(queued, AT, AT + minutes * MINUTE, rules).state)).toBe(before)
    }
    expect(total(accepted(cancelWaitingConstruction(queued, 'job-1', rules)))).toBe(before)
  })
})

describe('upgrade prerequisites', () => {
  const refinery = rules.construction.get('refinery')
  if (refinery === undefined) {
    throw new Error('the test rules have no refinery')
  }
  /** Level 2 of the refinery requires storage at level 3. */
  const gated = {
    ...rules,
    construction: new Map(rules.construction).set('refinery', {
      ...refinery,
      upgrade_prereqs: [{ from_level: 2, buildings_required: ['storage:3'] }],
    }),
  }
  const others = [building('life_support', 2, 2), building('refinery', 3, 1)]
  const order = { jobId: 'job-refinery', buildingId: 'b-refinery', queue: false }

  it('refuse an upgrade until the other building has its level', () => {
    const at = (level: number) => ({
      ...vip,
      buildings: [building('storage', 1, level), ...others],
    })
    expect(orderUpgrade(at(2), AT, order, gated)).toEqual({
      ok: false,
      refusal: {
        code: 'prerequisite_not_met',
        requirement: { buildingId: 'storage', level: 3 },
        currentLevel: 2,
      },
    })
    expect(orderUpgrade(at(3), AT, order, gated).ok).toBe(true)
  })

  it('count what the queue reaches, and keep the job that reaches it', () => {
    const busy = { ...vip, buildings: [...vip.buildings, ...others] }
    expect(refusalCode(orderUpgrade(busy, AT, order, gated))).toBe('prerequisite_not_met')
    const queued = accepted(orderUpgrade(accepted(upgrade(busy, 'b-storage')), AT, order, gated))
    expect(refusalCode(cancelWaitingConstruction(queued, 'job-0', gated))).toBe('needed_by_queue')
  })

  it('do not hold back the cancel of another job when they are newer than a waiting one', () => {
    const busy = { ...vip, buildings: [...vip.buildings, ...others] }
    const queuedBefore = accepted(orderUpgrade(busy, AT, order, rules))
    const queued = accepted(
      orderUpgrade(
        queuedBefore,
        AT,
        { jobId: 'job-life', buildingId: 'b-life_support', queue: true },
        gated,
      ),
    )
    expect(cancelWaitingConstruction(queued, 'job-life', gated)).toEqual({
      ok: true,
      state: queuedBefore,
    })
  })
  it('never let a blocked job skip a level when the one below it is cancelled', () => {
    const busy = {
      ...vip,
      buildings: [...vip.buildings, building('life_support', 2, 6), building('refinery', 3, 1)],
    }
    const lower = accepted(orderUpgrade(busy, AT, order, rules))
    const queued = accepted(orderUpgrade(lower, AT, { ...order, jobId: 'job-higher' }, rules))
    expect(refusalCode(cancelWaitingConstruction(queued, order.jobId, gated))).toBe(
      'needed_by_queue',
    )
  })
  it('still protect what a blocked job has from the queue', () => {
    const levelTwo = {
      ...rules,
      construction: new Map(gated.construction).set('refinery', {
        ...refinery,
        upgrade_prereqs: [{ from_level: 2, buildings_required: ['storage:2', 'radiators:9'] }],
      }),
    }
    // Without the running upgrade, storage stays at level 1.
    const busy = { ...vip, buildings: [...vip.buildings, ...others] }
    const queued = accepted(orderUpgrade(busy, AT, order, rules))
    expect(refusalCode(cancelRunningConstruction(queued, AT, 'b-storage', levelTwo))).toBe(
      'needed_by_queue',
    )
    expect(refusalCode(cancelRunningConstruction(queued, AT, 'b-storage', gated))).toBe(
      'needed_by_queue',
    )
  })
})
