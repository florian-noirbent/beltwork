import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import type { TripLine } from '../trip/lines.js'
import { cyclerPathFromRandom } from './cycler.js'
import {
  deliveryAllowed,
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryTripQuote,
  type DeliveryTripQuoteResult,
  type DeliveryWeek,
} from './delivery.js'
import { weekOf } from './week.js'

/** The week and path of ADR-0011, section 14. */
const WEEK: DeliveryWeek = {
  ...weekOf(Date.UTC(2027, 0, 4)),
  path: cyclerPathFromRandom(
    (() => {
      const draws = [0.1, 0.25, 0.625]
      return () => draws.shift()!
    })(),
    { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
    100,
  ),
  hasSuccessor: false,
}

const MARS_PARTS: ContractState = {
  id: 'mars-station-parts',
  resourceId: 'station_parts',
  rewardPerUnit: 3_000,
  demandUnits: 800,
  committedUnits: 0,
}
const MOON_KITS: ContractState = {
  id: 'moon-rig-kits',
  resourceId: 'rig_kits',
  rewardPerUnit: 2_400,
  demandUnits: 1_000,
  committedUnits: 0,
}

function contractsOf(...contracts: ContractState[]): ReadonlyMap<string, ContractState> {
  return new Map(contracts.map((contract) => [contract.id, contract]))
}

const ADA = { x: 4_000, y: 5_000 }
const FREIGHTER = { speedUnitsPerMin: 300 }
const WEDNESDAY_NOON = Date.UTC(2027, 0, 6, 12)

function deliver(contractId: string, quantity: number): TripLine {
  return { side: 'deliver', contractId, quantity }
}

function quoted(result: DeliveryTripQuoteResult): DeliveryTripQuote {
  if (!result.ok) {
    throw new Error(`expected a quote, got ${JSON.stringify(result)}`)
  }
  return result.quote
}

describe('quoteDeliveryTrip', () => {
  it("prices Ada's trip for both issuers at the fixed rewards (ADR-0011, section 14)", () => {
    const quote = quoted(
      quoteDeliveryTrip(
        WEEK,
        contractsOf(MARS_PARTS, MOON_KITS),
        [deliver(MARS_PARTS.id, 10), deliver(MOON_KITS.id, 5)],
        ADA,
        FREIGHTER,
        WEDNESDAY_NOON,
      ),
    )
    expect(quote.lines).toEqual([
      {
        contractId: MARS_PARTS.id,
        resourceId: 'station_parts',
        quantity: 10,
        rewardCredits: 30_000,
        committedBefore: 0,
        committedAfter: 10,
        fills: false,
      },
      {
        contractId: MOON_KITS.id,
        resourceId: 'rig_kits',
        quantity: 5,
        rewardCredits: 12_000,
        committedBefore: 0,
        committedAfter: 5,
        fills: false,
      },
    ])
    expect(quote.totalRewardCredits).toBe(42_000)
    expect(quote.meeting.arriveAt).toBe(Date.UTC(2027, 0, 6, 12, 3, 24, 75))
    expect(quote.meeting.returnAt).toBe(Date.UTC(2027, 0, 6, 12, 6, 48, 150))
  })

  it('serves two players for the last units in lock order (ADR-0011, section 16)', () => {
    const at = Date.UTC(2027, 0, 10, 15)
    const sunday = { ...MARS_PARTS, committedUnits: 790 }
    const bea = quoted(
      quoteDeliveryTrip(WEEK, contractsOf(sunday), [deliver(sunday.id, 8)], ADA, FREIGHTER, at),
    )
    expect(bea.lines[0]).toMatchObject({ committedAfter: 798, fills: false })

    const afterBea = { ...sunday, committedUnits: 798 }
    expect(
      quoteDeliveryTrip(WEEK, contractsOf(afterBea), [deliver(sunday.id, 8)], ADA, FREIGHTER, at),
    ).toEqual({
      ok: false,
      refusal: {
        code: 'contract_demand_limit',
        lines: [{ contractId: sunday.id, quantity: 8, maxQuantity: 2 }],
      },
    })
    const cal = quoted(
      quoteDeliveryTrip(WEEK, contractsOf(afterBea), [deliver(sunday.id, 2)], ADA, FREIGHTER, at),
    )
    expect(cal.lines[0]).toMatchObject({ committedAfter: 800, fills: true, rewardCredits: 6_000 })
  })

  it('refuses trade lines, whatever the other lines', () => {
    for (const lines of [
      [{ resourceId: 'station_parts', side: 'sale', quantity: 1 }],
      [deliver(MARS_PARTS.id, 1), { resourceId: 'iron_ore', side: 'purchase', quantity: 1 }],
    ] satisfies TripLine[][]) {
      expect(
        quoteDeliveryTrip(WEEK, contractsOf(MARS_PARTS), lines, ADA, FREIGHTER, WEDNESDAY_NOON),
      ).toEqual({ ok: false, refusal: { code: 'trip_mixed_destination' } })
    }
  })

  it('refuses a commit outside the week or after the next week exists', () => {
    const closed = {
      ok: false,
      refusal: { code: 'contract_closed', opensAt: WEEK.opensAt, closesAt: WEEK.closesAt },
    }
    const lines = [deliver(MARS_PARTS.id, 1)]
    const contracts = contractsOf(MARS_PARTS)
    expect(quoteDeliveryTrip(WEEK, contracts, lines, ADA, FREIGHTER, WEEK.opensAt - 1)).toEqual(
      closed,
    )
    expect(quoteDeliveryTrip(WEEK, contracts, lines, ADA, FREIGHTER, WEEK.closesAt)).toEqual(closed)
    expect(
      quoteDeliveryTrip(
        { ...WEEK, hasSuccessor: true },
        contracts,
        lines,
        ADA,
        FREIGHTER,
        WEDNESDAY_NOON,
      ),
    ).toEqual(closed)
    expect(quoteDeliveryTrip(WEEK, contracts, lines, ADA, FREIGHTER, WEEK.opensAt).ok).toBe(true)
  })

  it('refuses a trip that would meet the cycler after it left (ADR-0011, section 15)', () => {
    const result = quoteDeliveryTrip(
      WEEK,
      contractsOf(MARS_PARTS),
      [deliver(MARS_PARTS.id, 1)],
      { x: 500, y: 500 },
      FREIGHTER,
      Date.UTC(2027, 0, 10, 23, 30),
    )
    expect(result).toEqual({
      ok: false,
      refusal: {
        code: 'cycler_out_of_reach',
        lastDeliveryAt: Date.UTC(2027, 0, 10, 23, 23, 24, 549),
        closesAt: WEEK.closesAt,
      },
    })
  })

  it('refuses contracts that are not contracts of the week', () => {
    expect(
      quoteDeliveryTrip(
        WEEK,
        contractsOf(MARS_PARTS),
        [deliver(MARS_PARTS.id, 1), deliver('last-week', 2)],
        ADA,
        FREIGHTER,
        WEDNESDAY_NOON,
      ),
    ).toEqual({ ok: false, refusal: { code: 'contract_not_found', contractIds: ['last-week'] } })
  })

  it('lists every line over its demand, and never cuts one', () => {
    const fullKits = { ...MOON_KITS, committedUnits: 1_000 }
    expect(
      quoteDeliveryTrip(
        WEEK,
        contractsOf({ ...MARS_PARTS, committedUnits: 795 }, fullKits),
        [deliver(MARS_PARTS.id, 6), deliver(MOON_KITS.id, 1)],
        ADA,
        FREIGHTER,
        WEDNESDAY_NOON,
      ),
    ).toEqual({
      ok: false,
      refusal: {
        code: 'contract_demand_limit',
        lines: [
          { contractId: MARS_PARTS.id, quantity: 6, maxQuantity: 5 },
          { contractId: MOON_KITS.id, quantity: 1, maxQuantity: 0 },
        ],
      },
    })
  })

  it('throws for input the route never passes', () => {
    const contracts = contractsOf(MARS_PARTS, { ...MOON_KITS, resourceId: 'station_parts' })
    const quote = (lines: TripLine[], contractMap = contracts) =>
      quoteDeliveryTrip(WEEK, contractMap, lines, ADA, FREIGHTER, WEDNESDAY_NOON)
    expectDomainError(() => quote([]), 'invalid_contract_input')
    expectDomainError(() => quote([deliver(MARS_PARTS.id, 0)]), 'invalid_contract_input')
    expectDomainError(() => quote([deliver(MARS_PARTS.id, 1.5)]), 'invalid_contract_input')
    expectDomainError(
      () => quote([deliver(MARS_PARTS.id, 1), deliver(MARS_PARTS.id, 2)]),
      'invalid_contract_input',
    )
    expectDomainError(
      () => quote([deliver(MARS_PARTS.id, 1), deliver(MOON_KITS.id, 2)]),
      'invalid_contract_input',
    )
    expectDomainError(
      () => quote([deliver(MARS_PARTS.id, 1)], contractsOf({ ...MARS_PARTS, committedUnits: 801 })),
      'invalid_contract_input',
    )
  })
})

describe('deliveryAllowed', () => {
  it('opens contracts at the Trade Dock level of the config', () => {
    expect(deliveryAllowed(0, 3)).toBe(false)
    expect(deliveryAllowed(2, 3)).toBe(false)
    expect(deliveryAllowed(3, 3)).toBe(true)
    expect(deliveryAllowed(7, 3)).toBe(true)
    expectDomainError(() => deliveryAllowed(-1, 3), 'invalid_contract_input')
    expectDomainError(() => deliveryAllowed(3, 0), 'invalid_contract_input')
  })
})
