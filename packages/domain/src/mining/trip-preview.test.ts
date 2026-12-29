import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { MiningRig } from './operation.js'
import { miningRateAtAsteroid, miningRateUnitsPerMin } from './rate.js'
import {
  arriveAtAsteroid,
  completeMining,
  launchMiningOperation,
  returnHome,
  type MiningLaunchInput,
} from './transitions.js'
import { previewMiningTrip, type MiningTripPreviewInput } from './trip-preview.js'

const rig: MiningRig = { cargoUnits: 120, moveSpeedUnitsPerMin: 300, miningSpeedUnitsPerMin: 60 }
const composition = { iron_ore: 0.7, nickel_ore: 0.2, water_ice: 0.1 }

describe('previewMiningTrip', () => {
  it('foresees the haul, its resources and each part of the trip', () => {
    // 1500 map units at 300 per minute: 5 minutes each way. 120 units at 60 per minute: 2 minutes.
    expect(
      previewMiningTrip({
        rig,
        miningRateUnitsPerMin: 60,
        stationPosition: { x: 0, y: 0 },
        asteroidPosition: { x: 900, y: 1200 },
        asteroidRemainingUnits: 5000,
        composition,
      }),
    ).toEqual({
      haulUnits: 120,
      cargo: new Map([
        ['iron_ore', 84],
        ['nickel_ore', 24],
        ['water_ice', 12],
      ]),
      travelMs: 300_000,
      miningMs: 120_000,
      roundTripMs: 720_000,
    })
  })

  it('takes only the units left on an asteroid that has fewer than the cargo', () => {
    const preview = previewMiningTrip({
      rig,
      miningRateUnitsPerMin: 60,
      stationPosition: { x: 0, y: 0 },
      asteroidPosition: { x: 0, y: 0 },
      asteroidRemainingUnits: 30,
      composition,
    })

    expect(preview).toMatchObject({ haulUnits: 30, travelMs: 0, miningMs: 30_000 })
    expect(preview?.roundTripMs).toBe(30_000)
  })

  it('is null when the launch would reserve nothing', () => {
    expect(
      previewMiningTrip({
        rig,
        miningRateUnitsPerMin: 60,
        stationPosition: { x: 0, y: 0 },
        asteroidPosition: { x: 10, y: 0 },
        asteroidRemainingUnits: 0,
        composition,
      }),
    ).toBeNull()
  })

  const pointArbitrary = fc.record({
    x: fc.integer({ min: -20_000, max: 20_000 }),
    y: fc.integer({ min: -20_000, max: 20_000 }),
  })

  it('equals what the launch, the arrival, the end of mining and the return give', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          cargoUnits: fc.integer({ min: 1, max: 5_000 }),
          moveSpeedUnitsPerMin: fc.integer({ min: 1, max: 2_000 }),
          miningSpeedUnitsPerMin: fc.integer({ min: 1, max: 500 }),
        }),
        fc.double({ min: 0.5, max: 3, noNaN: true }),
        fc.double({ min: 0.5, max: 2, noNaN: true }),
        pointArbitrary,
        pointArbitrary,
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 0, max: 2_000_000_000_000 }),
        (anyRig, docksRateMultiplier, yieldMultiplier, station, asteroid, remaining, at) => {
          // The rate as a client has it: the docks' rate the station snapshot shows, times the
          // yield multiplier the map shows.
          const rate = miningRateAtAsteroid(
            miningRateUnitsPerMin({
              rigSpeedUnitsPerMin: anyRig.miningSpeedUnitsPerMin,
              docksRateMultiplier,
              yieldMultiplier: 1,
            }),
            yieldMultiplier,
          )
          const previewInput: MiningTripPreviewInput = {
            rig: anyRig,
            miningRateUnitsPerMin: rate,
            stationPosition: station,
            asteroidPosition: asteroid,
            asteroidRemainingUnits: remaining,
            composition,
          }
          const launchInput: MiningLaunchInput = {
            id: 'op-1',
            at,
            rig: anyRig,
            rigSlots: 1,
            docksRateMultiplier,
            activeOperations: 0,
            stationPosition: station,
            asteroid: {
              id: 'asteroid-1',
              templateId: 'metal_rich',
              yieldMultiplier,
              position: asteroid,
              remainingUnits: remaining,
              isDepleted: false,
            },
            estimatedAsteroidRemainingUnits: remaining,
            stationRigAtAsteroid: false,
            stationOverCapacity: false,
            launchUnderpowered: false,
          }

          const preview = previewMiningTrip(previewInput)
          const launch = launchMiningOperation(launchInput)
          if (!launch.ok || preview === null) {
            throw new Error('a launch at an asteroid with units left is not refused')
          }
          const launched = launch.transition.operation
          const arrived = arriveAtAsteroid(launched, launched.phaseFinishAt ?? at, {
            occupied: false,
            asteroidRemainingUnits: 0,
          }).operation
          const mined = completeMining(arrived, arrived.phaseFinishAt ?? at).operation
          const home = returnHome(mined, mined.phaseFinishAt ?? at, composition)

          expect(launched.miningRateUnitsPerMin).toBe(rate)
          expect(launched.quantityTarget).toBe(preview.haulUnits)
          expect(launched.travelMs).toBe(preview.travelMs)
          expect((arrived.phaseFinishAt ?? at) - arrived.phaseStartedAt).toBe(preview.miningMs)
          expect(home.operation.completedAt).toBe(at + preview.roundTripMs)
          expect(home.cargo).toEqual(preview.cargo)
        },
      ),
    )
  })
})
