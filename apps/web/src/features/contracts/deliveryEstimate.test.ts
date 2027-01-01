import { meetCycler } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  buildContractsResponse,
  fixtureLastDeliveryAt,
} from '../../test/fixtures/contractResponses'
import { buildHubsResponse } from '../../test/fixtures/marketResponses'
import { toContractsSnapshot } from './contractModels'
import { estimateDelivery } from './deliveryEstimate'

const snapshot = toContractsSnapshot(buildContractsResponse(), buildHubsResponse())
const station = snapshot.station!

function estimate(quantity: number, atMs = FIXTURE_WEDNESDAY_NOON, week = snapshot.week) {
  return estimateDelivery(week, snapshot.contracts[0]!, station, quantity, atMs)
}

describe('estimateDelivery', () => {
  it('is empty without a quantity', () => {
    expect(estimate(0)).toEqual({ kind: 'empty' })
  })

  it('prices the delivery at the fixed reward, with the meeting of meetCycler', () => {
    const result = estimate(10)
    const meeting = meetCycler(
      FIXTURE_CYCLER_PATH,
      FIXTURE_WEEK,
      FIXTURE_STATION.position,
      FIXTURE_STATION.speedUnitsPerMin,
      FIXTURE_WEDNESDAY_NOON,
    )

    if (result.kind !== 'priced' || !meeting.ok) {
      throw new Error('expected a priced trip')
    }
    expect(result.quote.totalRewardCredits).toBe(10 * 3_000)
    expect(result.quote.meeting).toEqual(meeting.meeting)
  })

  it('gives the largest quantity that fits over the demand left', () => {
    expect(estimate(761)).toEqual({ kind: 'demand_limit', maxQuantity: 760 })
  })

  it('says the cycler is out of reach after the last instant', () => {
    const last = fixtureLastDeliveryAt()

    expect(estimate(1, last + 1)).toEqual({ kind: 'out_of_reach', lastDeliveryAtMs: last })
  })

  it('refuses a past week', () => {
    expect(estimate(1, FIXTURE_WEDNESDAY_NOON, { ...snapshot.week, current: false })).toEqual({
      kind: 'closed',
    })
  })
})
