import { describe, expect, it } from 'vitest'
import type { ActiveMiningOperationRow } from '../types/app'
import { planNotifications, type StationEvent, stationEvents } from './stationNotifications'

const NOW_MS = Date.parse('2026-06-01T12:00:00Z')
const MINUTE_MS = 60_000
const inMinutes = (minutes: number) => NOW_MS + minutes * MINUTE_MS
const isoInMinutes = (minutes: number) => new Date(inMinutes(minutes)).toISOString()

const returningRig: ActiveMiningOperationRow = {
  id: 'operation-1',
  asteroidId: 'asteroid-1',
  status: 'returning',
  startedAt: isoInMinutes(-30),
  phaseStartedAt: isoInMinutes(-5),
  phaseFinishAt: isoInMinutes(5),
  returnOriginProgress: 1,
  quantity: 20,
  quantityTarget: 20,
  cargoCapacity: 40,
  estimatedAsteroidRemainingUnits: 100,
  asteroidRemainingUnitsAtLaunch: 120,
  miningRateUnitsPerMin: 2,
  travelMs: 10 * MINUTE_MS,
}

describe('stationEvents', () => {
  it('dates a rig that still mines at its return home', () => {
    const events = stationEvents(
      {
        operations: [{ ...returningRig, status: 'mining' }],
        buildings: [],
        freighterReturnsAtMs: [],
      },
      (type) => type,
    )

    expect(events).toEqual([{ kind: 'rig_home', atMs: inMinutes(15) }])
  })

  it('names the level a building reaches and leaves out the idle ones', () => {
    const nextLevel = {
      level: 3,
      cost: [],
      durationSec: 60,
      unmetPrerequisites: [],
      effects: [],
      lifeSupportGateLevel: null,
    }
    const events = stationEvents(
      {
        operations: [],
        buildings: [
          { type: 'refinery', status: 'upgrading', upgradeFinishAt: isoInMinutes(8), nextLevel },
          { type: 'storage', status: 'constructing', upgradeFinishAt: isoInMinutes(9), nextLevel },
          { type: 'assembler', status: 'idle', upgradeFinishAt: null, nextLevel },
        ],
        freighterReturnsAtMs: [inMinutes(20)],
      },
      (type) => type.toUpperCase(),
    )

    expect(events).toEqual([
      { kind: 'freighter_home', atMs: inMinutes(20) },
      { kind: 'building_done', atMs: inMinutes(8), text: 'REFINERY is now level 3.' },
      { kind: 'building_done', atMs: inMinutes(9), text: 'STORAGE is ready.' },
    ])
  })
})

describe('planNotifications', () => {
  it('puts what ends within ten minutes in one message, at the last of it', () => {
    const events: StationEvent[] = [
      { kind: 'freighter_home', atMs: inMinutes(60) },
      { kind: 'building_done', atMs: inMinutes(9), text: 'Refinery is now level 3.' },
      { kind: 'rig_home', atMs: inMinutes(5) },
      { kind: 'rig_home', atMs: inMinutes(7) },
    ]

    expect(planNotifications(events, NOW_MS)).toEqual([
      {
        id: 1,
        atMs: inMinutes(9),
        title: 'Station report',
        body: '2 mining rigs are home. Refinery is now level 3.',
      },
      { id: 2, atMs: inMinutes(60), title: 'Station report', body: 'Your freighter is home.' },
    ])
  })

  it('leaves out what is over already', () => {
    expect(planNotifications([{ kind: 'rig_home', atMs: NOW_MS }], NOW_MS)).toEqual([])
  })

  it('starts a new message after ten minutes, and leaves twenty at most', () => {
    const events: StationEvent[] = Array.from({ length: 25 }, (_, index) => ({
      kind: 'rig_home',
      atMs: inMinutes(1 + index * 10),
    }))

    const planned = planNotifications(events, NOW_MS)

    expect(planned).toHaveLength(20)
    expect(planned[19]).toMatchObject({ id: 20, atMs: inMinutes(191) })
  })
})
