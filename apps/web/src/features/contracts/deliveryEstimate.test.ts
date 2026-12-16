import { meetCycler } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  MARS_CONTRACT_ID,
  MOON_CONTRACT_ID,
  buildContractsResponse,
  buildMoonContract,
  fixtureLastDeliveryAt,
} from '../../test/fixtures/contractResponses'
import { buildHubsResponse } from '../../test/fixtures/marketResponses'
import { toContractsSnapshot } from './contractModels'
import { deliveryCargoUnits, estimateDelivery } from './deliveryEstimate'

const snapshot = toContractsSnapshot(buildContractsResponse(), buildHubsResponse())
const station = snapshot.station!

function estimate(
  lines: { contractId: string; quantity: number }[],
  atMs = FIXTURE_WEDNESDAY_NOON,
) {
  return estimateDelivery(snapshot.week, snapshot.contracts, station, lines, atMs)
}

describe('estimateDelivery', () => {
  it('is empty without a filled line', () => {
    expect(estimate([{ contractId: MARS_CONTRACT_ID, quantity: 0 }])).toEqual({ kind: 'empty' })
  })

  it('prices lines of both issuers at their fixed reward, with the meeting of meetCycler', () => {
    const result = estimate([
      { contractId: MARS_CONTRACT_ID, quantity: 10 },
      { contractId: MOON_CONTRACT_ID, quantity: 5 },
    ])
    const meeting = meetCycler(
      FIXTURE_CYCLER_PATH,
      FIXTURE_WEEK,
      FIXTURE_STATION.position,
      FIXTURE_STATION.speedUnitsPerMin,
      FIXTURE_WEDNESDAY_NOON,
    )

    expect(result.kind).toBe('priced')
    if (result.kind !== 'priced' || !meeting.ok) {
      throw new Error('expected a priced trip')
    }
    expect(result.quote.totalRewardCredits).toBe(10 * 3_000 + 5 * 2_000)
    expect(result.quote.meeting).toEqual(meeting.meeting)
  })

  it('gives the largest quantity that fits a line over the demand left', () => {
    const result = estimate([{ contractId: MARS_CONTRACT_ID, quantity: 761 }])

    expect(result).toEqual({
      kind: 'demand_limit',
      maxQuantities: new Map([[MARS_CONTRACT_ID, 760]]),
    })
  })

  it('says the cycler is out of reach after the last instant', () => {
    const last = fixtureLastDeliveryAt()

    expect(estimate([{ contractId: MARS_CONTRACT_ID, quantity: 1 }], last + 1)).toEqual({
      kind: 'out_of_reach',
      lastDeliveryAtMs: last,
    })
  })

  it('refuses two contracts of one resource and any line of a past week', () => {
    const twin = toContractsSnapshot(
      buildContractsResponse({
        contracts: [
          buildMoonContract(),
          buildMoonContract({ id: MARS_CONTRACT_ID, hub_id: 'ares_depot' }),
        ],
      }),
      buildHubsResponse(),
    )
    expect(
      estimateDelivery(
        twin.week,
        twin.contracts,
        station,
        [
          { contractId: MARS_CONTRACT_ID, quantity: 1 },
          { contractId: MOON_CONTRACT_ID, quantity: 1 },
        ],
        FIXTURE_WEDNESDAY_NOON,
      ),
    ).toEqual({ kind: 'same_resource', resourceId: 'coolant_cells' })

    expect(
      estimateDelivery(
        { ...snapshot.week, current: false },
        snapshot.contracts,
        station,
        [{ contractId: MARS_CONTRACT_ID, quantity: 1 }],
        FIXTURE_WEDNESDAY_NOON,
      ),
    ).toEqual({ kind: 'closed' })
  })
})

describe('deliveryCargoUnits', () => {
  it('sums the filled lines, which one leg carries', () => {
    expect(
      deliveryCargoUnits([
        { contractId: 'a', quantity: 10 },
        { contractId: 'b', quantity: 0 },
        { contractId: 'c', quantity: 5 },
      ]),
    ).toBe(15)
  })
})
