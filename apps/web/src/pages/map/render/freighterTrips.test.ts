import { describe, expect, it } from 'vitest'
import { toMarketTrip, type MarketTrip } from '../../../features/market/marketModels'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import { buildDeliveryTrip, buildTradeTrip } from '../../../test/fixtures/marketResponses'
import {
  drawFreighterTripOverlays,
  freighterLeg,
  freighterPosition,
  hasActiveFreighterTrip,
  tripDestination,
} from './freighterTrips'

/** Out from 12:00 to 12:05 and back by 12:10 (`buildTradeTrip`). */
const trip = toMarketTrip(buildTradeTrip())
const at = (time: string) => Date.parse(`2026-12-16T${time}.000Z`)

describe('freighterLeg', () => {
  it('flies out from the launch to the arrival, then back until the return', () => {
    expect(freighterLeg(trip, at('12:00:00'))).toEqual({ leg: 'outbound', progress: 0 })
    expect(freighterLeg(trip, at('12:01:00'))).toEqual({ leg: 'outbound', progress: 0.2 })
    expect(freighterLeg(trip, at('12:05:00'))).toEqual({ leg: 'returning', progress: 0 })
    expect(freighterLeg(trip, at('12:07:30'))).toEqual({ leg: 'returning', progress: 0.5 })
  })

  it('is at the station before the launch, as the browser clock may lag the server', () => {
    expect(freighterLeg(trip, at('11:59:00'))).toEqual({ leg: 'outbound', progress: 0 })
  })

  it('is home at the return and for a completed trip', () => {
    expect(freighterLeg(trip, at('12:10:00'))).toBeNull()
    expect(freighterLeg({ ...trip, phase: 'completed' }, at('12:01:00'))).toBeNull()
  })
})

describe('freighterPosition', () => {
  const station = { x: 0, y: 0 }
  const hub = { x: 1000, y: -500 }

  it('moves toward the hub on the way out and back toward the station on the way home', () => {
    expect(freighterPosition(station, hub, { leg: 'outbound', progress: 0.2 })).toEqual({
      x: 200,
      y: -100,
    })
    expect(freighterPosition(station, hub, { leg: 'returning', progress: 0.2 })).toEqual({
      x: 800,
      y: -400,
    })
    expect(freighterPosition(station, hub, { leg: 'returning', progress: 1 })).toEqual(station)
  })
})

describe('hasActiveFreighterTrip', () => {
  it('is true while a trip to a hub or a delivery trip is not completed', () => {
    const delivery = toMarketTrip(buildDeliveryTrip())
    expect(hasActiveFreighterTrip([trip])).toBe(true)
    expect(hasActiveFreighterTrip([{ ...trip, phase: 'returning' }])).toBe(true)
    expect(hasActiveFreighterTrip([{ ...trip, phase: 'completed' }])).toBe(false)
    expect(hasActiveFreighterTrip([delivery])).toBe(true)
    expect(hasActiveFreighterTrip([{ ...delivery, phase: 'completed' }])).toBe(false)
    expect(hasActiveFreighterTrip([])).toBe(false)
  })
})

describe('tripDestination', () => {
  const hubById = new Map([['ares_depot', { x: 100, y: 0 }]])

  it('is the hub of a trip to a hub and the stored meeting point of a delivery trip', () => {
    expect(tripDestination(trip, hubById)).toEqual({ x: 100, y: 0 })
    expect(tripDestination(toMarketTrip(buildDeliveryTrip()), hubById)).toEqual({
      x: 5_000,
      y: 4_500,
    })
    expect(tripDestination(toMarketTrip(buildTradeTrip({ hub_id: 'gone' })), hubById)).toBeNull()
  })
})

describe('drawFreighterTripOverlays', () => {
  const camera = { scale: 2, offsetX: 10, offsetY: 20 }
  const hubById = new Map([['ares_depot', { x: 100, y: 0 }]])

  function draw(trips: MarketTrip[], nowMs: number, playerStation = { x: 0, y: 0 }) {
    const { context, spies } = createCanvasContextDouble()
    drawFreighterTripOverlays(context, camera, { playerStation, trips, hubById, nowMs })
    return spies
  }

  it('draws the route from the station to the hub and the freighter on it, like a rig', () => {
    const spies = draw([trip], at('12:01:00'))

    expect(spies.setLineDash).toHaveBeenCalledWith([6, 6])
    expect(spies.moveTo).toHaveBeenCalledWith(10, 20)
    expect(spies.lineTo).toHaveBeenCalledWith(210, 20)
    // A fifth of the way out: 20 map units from the station.
    expect(spies.arc).toHaveBeenCalledTimes(1)
    expect(spies.arc).toHaveBeenCalledWith(50, 20, 4, 0, Math.PI * 2)
  })

  it('draws the freighter on its way home after the arrival', () => {
    const spies = draw([trip], at('12:07:30'))

    expect(spies.arc).toHaveBeenCalledWith(110, 20, 4, 0, Math.PI * 2)
  })

  it('draws the freighter of a delivery trip toward its meeting point, and back', () => {
    // Out from 12:00 to 14:00 to the meeting point (5 000, 4 500), back by 16:00.
    const delivery = toMarketTrip(buildDeliveryTrip())

    const { context, spies: out } = createCanvasContextDouble()
    drawFreighterTripOverlays(context, camera, {
      playerStation: { x: 0, y: 0 },
      trips: [delivery],
      hubById,
      nowMs: at('12:30:00'),
    })
    expect(out.lineTo).toHaveBeenCalledWith(5_000 * 2 + 10, 4_500 * 2 + 20)
    // A quarter of the way out: (1 250, 1 125) on the map.
    expect(out.arc).toHaveBeenCalledWith(1_250 * 2 + 10, 1_125 * 2 + 20, 4, 0, Math.PI * 2)
    // In the amber of the cycler, apart from the violet of a trip to a hub.
    expect(context.fillStyle).toBe('rgba(245, 158, 11, 0.95)')

    const back = draw([delivery], at('15:00:00'))
    expect(back.arc).toHaveBeenCalledWith(2_500 * 2 + 10, 2_250 * 2 + 20, 4, 0, Math.PI * 2)
  })

  it('draws nothing for a freighter home, an unknown hub or no station', () => {
    const delivery = toMarketTrip(buildDeliveryTrip())
    const elsewhere = toMarketTrip(buildTradeTrip({ hub_id: 'unknown_hub' }))

    expect(draw([trip], at('12:10:00')).arc).not.toHaveBeenCalled()
    expect(draw([delivery], at('16:00:00')).arc).not.toHaveBeenCalled()
    expect(draw([elsewhere], at('12:01:00')).arc).not.toHaveBeenCalled()

    const { context, spies } = createCanvasContextDouble()
    drawFreighterTripOverlays(context, camera, {
      playerStation: null,
      trips: [trip],
      hubById,
      nowMs: at('12:01:00'),
    })
    expect(spies.arc).not.toHaveBeenCalled()
  })
})
