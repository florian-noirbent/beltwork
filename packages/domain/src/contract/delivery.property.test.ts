import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { quoteTrip, type HubState } from '../hub/trip.js'
import type { DeliveryLine, TradeLine, TripLine } from '../trip/lines.js'
import { cyclerPosition, type CyclerPath } from './cycler.js'
import {
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryTripQuote,
  type DeliveryTripQuoteResult,
  type DeliveryWeek,
} from './delivery.js'
import { weekOf } from './week.js'

const MAP = { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 }
const PATH: CyclerPath = { entry: { x: 0, y: 5_000 }, exit: { x: 10_000, y: 5_000 } }
const WEEK: DeliveryWeek = { ...weekOf(Date.UTC(2027, 0, 4)), path: PATH, hasSuccessor: false }
const FREIGHTER = { speedUnitsPerMin: 300 }
/** On the path, at its middle: every commit of the first six days meets the cycler in time. */
const STATION = { x: 5_000, y: 5_000 }
const SIX_DAYS_MS = 6 * 86_400_000

const commitArbitrary = fc.integer({ min: WEEK.opensAt, max: WEEK.opensAt + SIX_DAYS_MS })

const contractsArbitrary = fc
  .array(
    fc.record({
      rewardPerUnit: fc.integer({ min: 1, max: 10_000 }),
      demandUnits: fc.integer({ min: 1, max: 500 }),
    }),
    { minLength: 1, maxLength: 4 },
  )
  .map((terms) =>
    terms.map((term, index): ContractState => ({
      id: `contract-${String(index)}`,
      resourceId: `resource-${String(index)}`,
      committedUnits: 0,
      ...term,
    })),
  )

function mapOf(contracts: readonly ContractState[]): ReadonlyMap<string, ContractState> {
  return new Map(contracts.map((contract) => [contract.id, contract]))
}

function deliver(contractId: string, quantity: number): DeliveryLine {
  return { side: 'deliver', contractId, quantity }
}

function quoteOf(result: DeliveryTripQuoteResult): DeliveryTripQuote {
  if (!result.ok) {
    throw new Error(`expected a quote, got ${JSON.stringify(result)}`)
  }
  return result.quote
}

/** The progress of each contract. */
function applied(
  contracts: ReadonlyMap<string, ContractState>,
  quote: DeliveryTripQuote,
): Map<string, ContractState> {
  const next = new Map(contracts)
  for (const line of quote.lines) {
    next.set(line.contractId, {
      ...next.get(line.contractId)!,
      committedUnits: line.committedAfter,
    })
  }
  return next
}

describe('quoteDeliveryTrip properties', () => {
  it('keeps the progress, the contributions and the rewards consistent over any deliveries', async () => {
    const requestArbitrary = fc.record({
      player: fc.integer({ min: 0, max: 4 }),
      picks: fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }),
      quantities: fc.array(fc.integer({ min: 1, max: 300 }), { minLength: 4, maxLength: 4 }),
      at: commitArbitrary,
    })
    await fc.assert(
      fc.property(
        contractsArbitrary,
        fc.array(requestArbitrary, { maxLength: 40 }),
        (initial, requests) => {
          let contracts: ReadonlyMap<string, ContractState> = mapOf(initial)
          const contributions = new Map<string, number>()
          const paid = new Map<string, number>()
          for (const request of requests) {
            const lines = request.picks
              .filter((pick) => pick < initial.length)
              .map((pick) => deliver(initial[pick]!.id, request.quantities[pick]!))
            if (lines.length === 0) {
              continue
            }
            const result = quoteDeliveryTrip(WEEK, contracts, lines, STATION, FREIGHTER, request.at)
            if (!result.ok) {
              expect(result.refusal.code).toBe('contract_demand_limit')
              continue
            }
            for (const line of result.quote.lines) {
              const key = `${String(request.player)}/${line.contractId}`
              contributions.set(key, (contributions.get(key) ?? 0) + line.quantity)
              paid.set(line.contractId, (paid.get(line.contractId) ?? 0) + line.rewardCredits)
            }
            contracts = applied(contracts, result.quote)
          }
          for (const contract of contracts.values()) {
            expect(contract.committedUnits).toBeLessThanOrEqual(contract.demandUnits)
            let contributed = 0
            for (const [key, units] of contributions) {
              if (key.endsWith(`/${contract.id}`)) {
                contributed += units
              }
            }
            expect(contract.committedUnits).toBe(contributed)
            expect(paid.get(contract.id) ?? 0).toBe(
              contract.committedUnits * contract.rewardPerUnit,
            )
          }
        },
      ),
    )
  })

  it('lets one player deliver the whole demand in one trip', async () => {
    await fc.assert(
      fc.property(contractsArbitrary, commitArbitrary, (initial, at) => {
        const lines = initial.map((contract) => deliver(contract.id, contract.demandUnits))
        const quote = quoteOf(
          quoteDeliveryTrip(WEEK, mapOf(initial), lines, STATION, FREIGHTER, at),
        )
        for (const [index, line] of quote.lines.entries()) {
          expect(line.fills).toBe(true)
          expect(line.committedAfter).toBe(initial[index]!.demandUnits)
        }
      }),
    )
  })

  it('pays the same for a delivery cut into parts as for the single delivery', async () => {
    await fc.assert(
      fc.property(
        contractsArbitrary,
        fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 1, maxLength: 8 }),
        commitArbitrary,
        (initial, parts, at) => {
          const contract = {
            ...initial[0]!,
            demandUnits: parts.reduce((sum, part) => sum + part, 0),
          }
          const single = quoteOf(
            quoteDeliveryTrip(
              WEEK,
              mapOf([contract]),
              [deliver(contract.id, contract.demandUnits)],
              STATION,
              FREIGHTER,
              at,
            ),
          )
          let contracts: ReadonlyMap<string, ContractState> = mapOf([contract])
          let reward = 0
          for (const part of parts) {
            const quote = quoteOf(
              quoteDeliveryTrip(
                WEEK,
                contracts,
                [deliver(contract.id, part)],
                STATION,
                FREIGHTER,
                at,
              ),
            )
            reward += quote.totalRewardCredits
            contracts = applied(contracts, quote)
          }
          expect(reward).toBe(single.totalRewardCredits)
          expect(contracts.get(contract.id)!.committedUnits).toBe(single.lines[0]!.committedAfter)
        },
      ),
    )
  })

  it('accepts the largest quantity a refusal reports and refuses one unit more', async () => {
    await fc.assert(
      fc.property(
        contractsArbitrary,
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        fc.integer({ min: 1, max: 100 }),
        commitArbitrary,
        (initial, progress, over, at) => {
          const base = initial[0]!
          const contract = {
            ...base,
            committedUnits: Math.floor(progress * base.demandUnits),
          }
          const left = contract.demandUnits - contract.committedUnits
          const contracts = mapOf([contract])
          const quote = (quantity: number) =>
            quoteDeliveryTrip(
              WEEK,
              contracts,
              [deliver(contract.id, quantity)],
              STATION,
              FREIGHTER,
              at,
            )
          const refused = quote(left + over)
          expect(refused).toEqual({
            ok: false,
            refusal: {
              code: 'contract_demand_limit',
              lines: [{ contractId: contract.id, quantity: left + over, maxQuantity: left }],
            },
          })
          expect(quote(left).ok).toBe(true)
          expect(quote(left + 1).ok).toBe(false)
        },
      ),
    )
  })

  it('accepts no commit outside the week and none that meets the cycler after it left', async () => {
    await fc.assert(
      fc.property(
        contractsArbitrary,
        fc.integer({ min: WEEK.opensAt - 86_400_000, max: WEEK.closesAt + 86_400_000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (initial, at, fx, fy) => {
          const station = { x: MAP.maxX * fx, y: MAP.maxY * fy }
          const lines = [deliver(initial[0]!.id, 1)]
          const result = quoteDeliveryTrip(WEEK, mapOf(initial), lines, station, FREIGHTER, at)
          if (at < WEEK.opensAt || at >= WEEK.closesAt) {
            expect(result.ok).toBe(false)
            expect(!result.ok && result.refusal.code).toBe('contract_closed')
          }
          if (result.ok) {
            expect(result.quote.meeting.arriveAt).toBeLessThan(WEEK.closesAt)
            expect(result.quote.meeting.meetingPoint).toEqual(
              cyclerPosition(PATH, WEEK, result.quote.meeting.arriveAt),
            )
          }
        },
      ),
    )
  })

  it('refuses a request with trade lines and delivery lines, whatever the lines', async () => {
    const tradeLine: fc.Arbitrary<TradeLine> = fc.record({
      resourceId: fc.constantFrom('iron_ore', 'station_parts', 'rig_kits'),
      side: fc.constantFrom('sale' as const, 'purchase' as const),
      quantity: fc.integer({ min: -5, max: 1_000 }),
    })
    const deliveryLine: fc.Arbitrary<DeliveryLine> = fc.record({
      side: fc.constant('deliver' as const),
      contractId: fc.string({ maxLength: 8 }),
      quantity: fc.integer({ min: -5, max: 1_000 }),
    })
    const hub: HubState = new Map()
    await fc.assert(
      fc.property(
        fc.array(tradeLine, { minLength: 1, maxLength: 4 }),
        fc.array(deliveryLine, { minLength: 1, maxLength: 4 }),
        fc.integer({ min: WEEK.opensAt - 1_000, max: WEEK.closesAt + 1_000 }),
        (trades, deliveries, at) => {
          const lines: TripLine[] = [...trades, ...deliveries].sort((one, other) =>
            one.quantity === other.quantity ? 0 : one.quantity < other.quantity ? -1 : 1,
          )
          const mixed = { ok: false, refusal: { code: 'trip_mixed_destination' } }
          expect(quoteTrip(hub, lines, 0.05)).toEqual(mixed)
          expect(quoteDeliveryTrip(WEEK, new Map(), lines, STATION, FREIGHTER, at)).toEqual(mixed)
        },
      ),
    )
  })
})
