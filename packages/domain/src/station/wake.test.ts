import { describe, expect, it } from 'vitest'
import {
  blockedJob,
  factoryBuilding,
  pendingJob,
  runningJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { fullSpeedStationRules as rules } from '../test-support/station-rules.js'
import { EXAMPLE_TRIP_TRANSIT_CREDITS, tradeTrip } from '../test-support/trade-trips.js'
import { rigsAwayOperations } from '../test-support/mining-operations.js'
import type { FactoryJob } from './factory.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'
import { nextWakeAt, nextWakeAtWithTerms, STATION_WAKE_WINDOW_MS, wakeWindowEnd } from './wake.js'

const DAY = Date.UTC(2027, 0, 4)
const MINUTE_MS = 60_000

function clock(hours: number, minutes: number, seconds = 0, ms = 0): number {
  return DAY + ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms
}

/** In the wake window from 06:00 to 12:00, whose look-ahead ends at 18:00. */
const START = clock(8, 0)
const LOOK_AHEAD_END = clock(18, 0)
/** Metal Plating at level 1 (10 metals in, 6 plates out, 60 s). */
const CYCLE = { startedAt: START, durationMs: MINUTE_MS, outputPermille: 1000 }
/** A job whose first cycle, which writes a journal entry, is over. */
const PAST_FIRST = { cyclesCompleted: 1 }

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  lastSimulatedAt = START,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations: [],
    lastSimulatedAt,
    buildings,
    inventory: quantityMap(Object.entries(inventory)),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    conditions: [],
  }
}

/** Level 1, with a storage building (60 m3). */
function refineryWith(job: FactoryJob, metals: number): StationState {
  return station([factoryBuilding('refinery', 3, 1, job), storageBuilding(9)], { metals })
}

/** With and without the fast path of the cycle ends, which must agree. */
function wakes(state: StationState): [number | null, number | null] {
  return [nextWakeAt(state, rules), nextWakeAtWithTerms(REPLAY_TERMS, state, rules)]
}

describe('wakeWindowEnd', () => {
  it('ends the look-ahead at the end of the window after the one that holds the instant', () => {
    expect(STATION_WAKE_WINDOW_MS).toBe(6 * 60 * MINUTE_MS)
    expect(wakeWindowEnd(clock(6, 0))).toBe(LOOK_AHEAD_END)
    expect(wakeWindowEnd(START)).toBe(LOOK_AHEAD_END)
    expect(wakeWindowEnd(clock(11, 59, 59, 999))).toBe(LOOK_AHEAD_END)
    expect(wakeWindowEnd(clock(12, 0))).toBe(clock(24, 0))
  })
})

describe('nextWakeAt', () => {
  it('has no wake when nothing will change', () => {
    expect(wakes(refineryWith(blockedJob('refine_metal_plates'), 9))).toEqual([null, null])
  })

  it('wakes at once for an overdue change, as nextChangeAt reports it', () => {
    const pending = refineryWith(pendingJob('refine_metal_plates'), 100)
    expect(nextChangeAt(pending, rules)).toBe(START)
    expect(wakes(pending)).toEqual([START, START])
  })

  it('wakes at the end of the first cycle of a job, continuous or batch', () => {
    for (const targetCycles of [null, 1, 5]) {
      const state = refineryWith(runningJob('refine_metal_plates', CYCLE, { targetCycles }), 900)
      expect(wakes(state)).toEqual([START + MINUTE_MS, START + MINUTE_MS])
    }
  })

  it('skips the later cycle ends of a continuous job and wakes when the start pass blocks it', () => {
    // The running cycle took its inputs; 900 metals start 90 more, and the start pass at the end
    // of the 91st cycle blocks the job.
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 900)
    expect(nextChangeAt(state, rules)).toBe(START + MINUTE_MS)
    expect(wakes(state)).toEqual([START + 91 * MINUTE_MS, START + 91 * MINUTE_MS])
  })

  it('wakes at the cycle end at which a batch reaches its target', () => {
    const state = refineryWith(
      runningJob('refine_metal_plates', CYCLE, { ...PAST_FIRST, targetCycles: 6 }),
      1_000,
    )
    expect(wakes(state)).toEqual([START + 5 * MINUTE_MS, START + 5 * MINUTE_MS])
  })

  it('wakes at the first cycle end at or after the look-ahead when nothing else happens', () => {
    // 50 000 metals last far beyond 18:00, which is the end of the 600th cycle.
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 50_000)
    expect(wakes(state)).toEqual([LOOK_AHEAD_END, LOOK_AHEAD_END])

    const offGrid = refineryWith(
      runningJob('refine_metal_plates', { ...CYCLE, durationMs: 70_000 }, PAST_FIRST),
      50_000,
    )
    // The running cycle takes 70 s and the next ones 60 s: the cycle ends at 70 s plus a whole
    // number of minutes, and the first of them after 18:00 is 10 s after it.
    expect(wakes(offGrid)).toEqual([LOOK_AHEAD_END + 10_000, LOOK_AHEAD_END + 10_000])
  })

  it('finds the same wake from every settle of the window before it', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 50_000)
    for (const at of [START + 1, START + 30 * MINUTE_MS + 7, clock(11, 59, 59, 999)]) {
      const settled = simulateStation(state, START, at, rules).state
      expect(nextChangeAt(settled, rules)).toBeLessThan(LOOK_AHEAD_END)
      expect(nextWakeAt(settled, rules)).toBe(LOOK_AHEAD_END)
    }
    // A settle in the next window looks one window further.
    const nextWindow = simulateStation(state, START, clock(12, 0, 30), rules).state
    expect(nextWakeAt(nextWindow, rules)).toBe(clock(24, 0))
  })

  it('wakes a station that changes only quietly, and that only its wake settles, every two windows', () => {
    // Each wake falls at the start of a window, and the look-ahead from there ends two windows
    // later: 18:00, then 06:00 and 18:00 of the next day.
    let state = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 50_000)
    const wakeInstants: number[] = []
    for (let settles = 0; settles < 3; settles += 1) {
      const wake = nextWakeAt(state, rules)
      if (wake === null) {
        throw new Error('expected a wake')
      }
      wakeInstants.push(wake)
      state = simulateStation(state, state.lastSimulatedAt, wake, rules).state
    }
    expect(wakeInstants).toEqual([LOOK_AHEAD_END, clock(30, 0), clock(42, 0)])
  })

  it('skips the start of a job that unblocks, and wakes when a job blocks again', () => {
    // ADR-0006, worked example 2: the assembler starts at 09:00:55.358 and the refinery blocks at
    // 09:01:50.716.
    const started = runStartPass(
      station(
        [
          factoryBuilding('refinery', 3, 2, pendingJob('refine_polymer_parts', PAST_FIRST)),
          factoryBuilding(
            'assembler',
            4,
            1,
            pendingJob('assemble_emergency_coolant_pack', { ...PAST_FIRST, targetCycles: 3 }),
          ),
          storageBuilding(9),
        ],
        { carbon_materials: 20, polymer_parts: 0, water: 100 },
        clock(9, 0),
      ),
      rules,
    ).state
    expect(started.buildings[1]?.job?.status).toBe('blocked')
    expect(nextChangeAt(started, rules)).toBe(clock(9, 0, 55, 358))
    expect(wakes(started)).toEqual([clock(9, 1, 50, 716), clock(9, 1, 50, 716)])

    // After the block, the assembler's batch finishes at 09:04:05.358, with a cycle end at
    // 09:02:30.358 before it that changes nothing outside the station.
    const blocked = simulateStation(started, clock(9, 0), clock(9, 1, 50, 716), rules).state
    expect(nextChangeAt(blocked, rules)).toBe(clock(9, 2, 30, 358))
    expect(nextWakeAt(blocked, rules)).toBe(clock(9, 4, 5, 358))
  })

  it('wakes at a change of a term that is not quiet before the factory changes', () => {
    const running = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 900)
    const finishAt = START + 10 * MINUTE_MS + 500
    const upgrading: StationState = {
      ...running,
      buildings: running.buildings.map((building) =>
        building.buildingType === 'storage'
          ? { ...building, upgrade: { startedAt: START - MINUTE_MS, finishAt } }
          : building,
      ),
    }
    expect(wakes(upgrading)).toEqual([finishAt, finishAt])
  })

  it('wakes at a mining phase end before the factory changes', () => {
    // The rig ends mining at 08:01:30, between the first two cycle ends of the refinery.
    const phaseEnd = START + 90_000
    const [mining] = rigsAwayOperations(1, START)
    if (mining === undefined) {
      throw new Error('expected one operation')
    }
    const state: StationState = {
      ...refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 900),
      miningOperations: [{ ...mining, phaseFinishAt: phaseEnd }],
    }
    expect(nextChangeAt(state, rules)).toBe(START + MINUTE_MS)
    expect(wakes(state)).toEqual([phaseEnd, phaseEnd])
  })

  it('wakes at the arrival and at the return of a trade trip before the factory changes', () => {
    const legMs = 90_000
    const state: StationState = {
      ...refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 900),
      tradeTrips: [tradeTrip({ id: 'trip-1', launchedAt: START, legMs })],
      transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS,
    }
    expect(nextChangeAt(state, rules)).toBe(START + MINUTE_MS)
    expect(wakes(state)).toEqual([START + legMs, START + legMs])

    const arrived = simulateStation(state, START, START + legMs, rules).state
    expect(nextChangeAt(arrived, rules)).toBe(START + 2 * MINUTE_MS)
    expect(wakes(arrived)).toEqual([START + 2 * legMs, START + 2 * legMs])
  })

  it('skips the instant burning brings the station to capacity, and the start it allows', () => {
    // 74 990 metals and 10 water take 2 000 cm3 more than storage holds. Burning 0.08 water per
    // second, the station fits 12.501 s later, and the batch of two cycles that `storage_full`
    // blocked starts then. The water runs dry at 08:02:05, during the batch, so its warning is the
    // first entry.
    const overFull = station(
      [
        stationBuilding('fusion_reactor', 1),
        factoryBuilding(
          'refinery',
          3,
          1,
          blockedJob('refine_metal_plates', { ...PAST_FIRST, targetCycles: 3 }, 'storage_full'),
        ),
        stationBuilding('life_support', 4),
        storageBuilding(9),
      ],
      { metals: 74_990, water: 10 },
    )
    const fitsAt = START + 12_501
    expect(nextChangeAt(overFull, rules)).toBe(fitsAt)
    const fits = simulateStation(overFull, START, fitsAt, rules)
    expect(fits.state.buildings[1]?.job?.status).toBe('running')
    expect(fits.journal).toEqual([])
    const dryAt = START + 125_000
    expect(wakes(overFull)).toEqual([dryAt, dryAt])
  })

  it('wakes at the dry instant of the burn, which writes the warning of the dry resource', () => {
    // 100 water run dry at 08:20:50 (ADR-0007, example 2), and nothing changes after it.
    const burning = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        stationBuilding('life_support', 4),
      ],
      { water: 100 },
    )
    const dryAt = START + 1_250_000
    expect(nextChangeAt(burning, rules)).toBe(dryAt)
    expect(wakes(burning)).toEqual([dryAt, dryAt])
    const dry = simulateStation(burning, START, dryAt, rules)
    expect(dry.journal).toEqual([{ kind: 'resource_dry', occurredAt: dryAt, resourceKey: 'water' }])
    expect(wakes(dry.state)).toEqual([null, null])
  })

  describe('with terms of a test', () => {
    /** Reports one instant once and changes nothing but a marker there. */
    function alarm(at: number, quiet: boolean): StationTerm {
      return {
        name: 'alarm',
        step: 'level_changes',
        quiet,
        nextChangeAt: (state) => (state.inventory.has('alarm_rang') ? null : at),
        applyAt: (state, instant) =>
          instant >= at && !state.inventory.has('alarm_rang')
            ? {
                state: {
                  ...state,
                  inventory: quantityMap([...state.inventory, ['alarm_rang', 1]]),
                },
                journal: [],
              }
            : { state, journal: [] },
      }
    }

    it('wakes at every instant of a term that is not quiet, and only at the journal of a quiet one', () => {
      const state = refineryWith(runningJob('refine_metal_plates', CYCLE, PAST_FIRST), 900)
      const at = START + 5 * MINUTE_MS + 1
      expect(nextWakeAtWithTerms([alarm(at, false), ...STATION_TERMS], state, rules)).toBe(at)
      expect(nextWakeAtWithTerms([alarm(at, true), ...STATION_TERMS], state, rules)).toBe(
        START + 91 * MINUTE_MS,
      )
    })
  })
})
