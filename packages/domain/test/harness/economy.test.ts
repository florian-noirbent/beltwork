import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  distanceUnits,
  lastDeliveryInstant,
  ledgerEntryTag,
  nextReward,
  quoteDeliveryTrip,
  type Point,
} from '../../src/index.js'
import type { HarnessWeek } from './board.js'
import { formatReport } from './format.js'
import { economyReport, type EconomyReport } from './report.js'
import {
  CONTRACTOR_POSITIONS,
  DEFAULT_BOTS,
  isDeliveringBot,
  runEconomy,
  type EconomyRun,
} from './run.js'

/**
 * The CI test of the economy harness (roadmap item `P7-06`): eight simulated weeks of the default
 * bots on the repository's config, with the contracts of the first week at their seed, and the
 * rules of the design asserted on what they did. The harness asserts no target for the ratio of
 * sinks to faucets, for the growth of the money supply or for what hauling earns: it reports them.
 */

const WEEKS = 8
/** The daily active players of the main run: 10, then 14 from the fifth week on. */
const PLAYERS = { initial: 10, changesAtWeek: 4, changed: 14 }
/** The week (index) from which the controller must have settled. */
const SETTLED_FROM_WEEK = 5
/** Slack for the floating-point distance of a meeting against the freighter's reach. */
const REACH_EPSILON = 1e-6

const catalog = await loadGameCatalog()
const config = catalog.config

/** A deep, mutable copy of the repository's config (plain JSON). */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(config)) as GameConfig
}

/** The config with every contract seed at a share of its resource's reference value. */
function withSeeds(share: number): GameConfig {
  const copy = configCopy()
  for (const issuer of copy.contracts.issuers) {
    for (const template of issuer.templates) {
      const reference = copy.resources.resources.find(
        (resource) => resource.id === template.resource_id,
      )
      template.seed_price_credits = Math.round((reference?.base_value_credits ?? 0) * share)
    }
  }
  return copy
}

let main: EconomyRun
let mainReport: EconomyReport
let heldBack: EconomyRun
let heldBackReport: EconomyReport

beforeAll(() => {
  main = runEconomy(config, { weeks: WEEKS, players: PLAYERS, policy: 'compete' })
  mainReport = economyReport(main)
  heldBack = runEconomy(config, { weeks: WEEKS, players: PLAYERS, policy: 'hold_back' })
  heldBackReport = economyReport(heldBack)
}, 120_000)

function weeksOf(run: EconomyRun): readonly HarnessWeek[] {
  return run.world.board.weeks()
}

describe('economy harness: hub stocks and goods', () => {
  it('keeps every hub stock in [0, max_stock], equal to its seed plus the units sold less the units bought', () => {
    for (const run of [main, heldBack]) {
      for (const sample of run.hubSamples) {
        for (const [key, stock] of sample.stocks) {
          const [hubId = '', resourceId = ''] = key.split('/')
          expect(stock).toBeGreaterThanOrEqual(0)
          expect(stock).toBeLessThanOrEqual(
            run.world.markets.parameters(hubId, resourceId).maxStock,
          )
        }
      }
    }
    for (const line of [...mainReport.commodities, ...heldBackReport.commodities]) {
      expect(line.finalStock).toBe(line.seedStock + line.unitsSold - line.unitsBought)
    }
  })

  it('creates and removes no unit with a hub trade: goods change only by mining, production, construction and deliveries', () => {
    // The world checks every trip commit and every delivery as it happens, and throws when one
    // changes the goods otherwise; the run getting here is that check. The identity of the whole
    // run is checked here, resource by resource.
    for (const line of mainReport.goods) {
      expect(line.drift).toBe(0)
      expect(line.end).toBe(
        line.start +
          line.startingKits +
          line.mined +
          line.stationProcess +
          line.construction +
          line.delivered,
      )
    }
    const delivered = new Map<string, number>()
    for (const trip of main.world.deliveryTrips) {
      for (const line of trip.lines) {
        delivered.set(line.resourceId, (delivered.get(line.resourceId) ?? 0) + line.quantity)
      }
    }
    for (const line of mainReport.goods) {
      // A sum, not a negation: a resource nobody delivered has `delivered` 0, and -0 is not 0.
      expect(line.delivered + (delivered.get(line.resourceId) ?? 0)).toBe(0)
    }
    expect(main.world.markets.trades().length).toBeGreaterThan(100)
  })

  it('accounts for every unit of a run with the hub stock drift that the game does not have', () => {
    // The drift is a run option for owner question Q1 of gameconfig/README.md, not a rule (D21):
    // its units must still be accounted for, so that a run with it reports goods that balance.
    const drifting = runEconomy(config, {
      weeks: 2,
      players: PLAYERS,
      policy: 'compete',
      drift: { halfLifeMs: 2 * 86_400_000 },
    })
    const report = economyReport(drifting)
    expect(report.commodities.some((line) => line.driftUnits !== 0)).toBe(true)
    for (const line of report.commodities) {
      expect(line.finalStock).toBe(
        line.seedStock + line.unitsSold - line.unitsBought + line.driftUnits,
      )
      expect(line.minStock).toBeGreaterThanOrEqual(0)
      expect(line.highestStock).toBeLessThanOrEqual(line.maxStock)
    }
    for (const line of report.goods) {
      expect(line.end).toBe(
        line.start +
          line.startingKits +
          line.mined +
          line.stationProcess +
          line.construction +
          line.delivered +
          line.drift,
      )
    }
    expect(() =>
      runEconomy(config, {
        weeks: 1,
        players: PLAYERS,
        policy: 'compete',
        drift: { halfLifeMs: 0 },
      }),
    ).toThrow('the drift half-life must be above zero')
  }, 60_000)

  it('never pays out more net credits for a hub commodity than the bound of the design', () => {
    for (const line of [...mainReport.commodities, ...heldBackReport.commodities]) {
      expect(line.netPaidCredits).toBeLessThanOrEqual(line.boundCredits)
    }
  })

  it('refuses the dumper with hub_stock_limit once it filled a commodity; the price stays while nobody trades and rises on a purchase', () => {
    const refusal = main.world.refusals.find(
      (candidate) =>
        candidate.botId === 'dumper' &&
        candidate.action === 'trade' &&
        candidate.code === 'hub_stock_limit',
    )
    expect(refusal).toBeDefined()
    const hubId = refusal?.hubId ?? ''
    const resourceId = refusal?.resourceIds?.[0] ?? ''
    const key = `${hubId}/${resourceId}`
    const parameters = main.world.markets.parameters(hubId, resourceId)
    const refusedAt = refusal?.at ?? 0
    const commodityTrades = main.world.markets
      .trades()
      .filter((trade) => trade.hubId === hubId && trade.resourceId === resourceId)
    const atRefusal =
      commodityTrades.filter((trade) => trade.at <= refusedAt).at(-1)?.stockAfter ??
      parameters.targetStock
    expect(parameters.maxStock - atRefusal).toBeLessThan(main.world.freighter().cargoUnits)

    const nextTrade = commodityTrades.find((trade) => trade.at > refusedAt)
    const quiet = main.hubSamples.filter(
      (sample) => sample.at > refusedAt && (nextTrade === undefined || sample.at < nextTrade.at),
    )
    expect(quiet.length).toBeGreaterThan(0)
    for (const sample of quiet) {
      expect(sample.stocks.get(key)).toBe(atRefusal)
    }

    const spotBefore = main.world.markets.spot(hubId, resourceId, main.endAt)
    const buyer = main.world
      .botIds()
      .find(
        (botId) =>
          main.world.trade(botId, main.endAt, hubId, [
            { resourceId, side: 'purchase', quantity: 50 },
          ]).ok,
      )
    expect(buyer).toBeDefined()
    expect(main.world.markets.spot(hubId, resourceId, main.endAt)).toBeGreaterThan(spotBefore)
  })
})

describe('economy harness: the bots of the roadmap item', () => {
  it('lets the hauler buy at one hub and sell the goods at another on a second trip', () => {
    const trades = main.world.markets.trades().filter((trade) => trade.botId === 'hauler')
    const purchases = trades.filter((trade) => trade.side === 'purchase')
    expect(purchases.length).toBeGreaterThan(0)
    for (const purchase of purchases) {
      const home = main.world.hubTrips.find((trip) => trip.tripId === purchase.tripId)
      const resale = trades.find(
        (trade) =>
          trade.side === 'sale' &&
          trade.resourceId === purchase.resourceId &&
          trade.hubId !== purchase.hubId &&
          trade.tripId !== purchase.tripId &&
          trade.at >= (home?.returnAt ?? Number.POSITIVE_INFINITY),
      )
      expect(resale).toBeDefined()
    }
  })

  it('places the contractors at the centre, at the middle of an edge and in a corner, the large one at every last level and the two medium ones differing only in position', () => {
    const bounds = main.world.rules.contracts.worldBounds
    const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
    const contractors = DEFAULT_BOTS.filter((profile) => profile.role === 'contractor')
    const at = (position: Point) => contractors.filter((bot) => bot.position === position)
    expect(CONTRACTOR_POSITIONS.centre).toEqual(centre)
    expect(CONTRACTOR_POSITIONS.edge.x).toBe(centre.x)
    // The edge and the corner stand at the same small distance inside the map's sides.
    const inset = CONTRACTOR_POSITIONS.edge.y - bounds.minY
    expect(inset).toBeGreaterThan(0)
    expect(inset).toBeLessThan((bounds.maxY - bounds.minY) / 20)
    expect(CONTRACTOR_POSITIONS.corner).toEqual({ x: bounds.minX + inset, y: bounds.minY + inset })
    expect(at(CONTRACTOR_POSITIONS.centre).length).toBeGreaterThan(0)
    expect(at(CONTRACTOR_POSITIONS.edge).length).toBeGreaterThan(0)
    expect(at(CONTRACTOR_POSITIONS.corner).length).toBeGreaterThan(0)
    const [centreTwin, cornerTwin] = ['contractor-medium-centre', 'contractor-medium-corner'].map(
      (id) => DEFAULT_BOTS.find((profile) => profile.id === id),
    )
    expect(centreTwin?.position).toEqual(CONTRACTOR_POSITIONS.centre)
    expect(cornerTwin?.position).toEqual(CONTRACTOR_POSITIONS.corner)
    expect({ ...cornerTwin, id: '', label: '', position: null }).toEqual({
      ...centreTwin,
      id: '',
      label: '',
      position: null,
    })
    const large = DEFAULT_BOTS.find((profile) => profile.id === 'contractor-large')
    expect(large?.position).toEqual(CONTRACTOR_POSITIONS.centre)
    expect(large?.buildingLevels).toEqual(
      Object.fromEntries(
        config.buildings.buildings.map((building) => [building.id, building.max_level]),
      ),
    )
    const timings = contractors.map((profile) => profile.timing)
    expect(timings.filter((timing) => timing === 'full_freighter').length).toBe(
      timings.filter((timing) => timing === 'closest_approach').length,
    )
  })
})

describe('economy harness: deliveries and the cycler', () => {
  it('never lets a contract take more than its demand', () => {
    for (const run of [main, heldBack]) {
      for (const week of weeksOf(run)) {
        for (const contract of week.contracts) {
          const contributed = [...contract.contributions.values()].reduce(
            (sum, units) => sum + units,
            0,
          )
          expect(contract.committedUnits).toBe(contributed)
          expect(contract.committedUnits).toBeLessThanOrEqual(contract.terms.demandUnits)
          expect(contract.paidCredits).toBe(contract.committedUnits * contract.terms.rewardPerUnit)
        }
      }
    }
  })

  it('meets the cycler before the end of the week on every delivery trip and pays the reward then', () => {
    const weeks = weeksOf(main)
    expect(main.world.deliveryTrips.length).toBeGreaterThan(50)
    for (const trip of main.world.deliveryTrips) {
      const week = weeks[trip.weekIndex]
      expect(trip.arriveAt).toBeLessThan(week?.closesAt ?? 0)
      const release = main.world.releases.find((candidate) => candidate.tripId === trip.tripId)
      expect(release?.at).toBe(trip.arriveAt)
      expect(release?.credits).toBe(trip.lines.reduce((sum, line) => sum + line.rewardCredits, 0))
      expect(trip.meetingPoint).toEqual(trip.cyclerAtArrival)
      const station = positionOf(trip.botId)
      expect(distanceUnits(station, trip.meetingPoint)).toBeLessThanOrEqual(
        trip.reachUnits + REACH_EPSILON,
      )
    }
  })

  it('refuses a commit that would come too late with cycler_out_of_reach', () => {
    let checked = 0
    for (const week of weeksOf(main)) {
      for (const profile of DEFAULT_BOTS.filter(isDeliveringBot)) {
        const speed = main.world.freighter().moveSpeedUnitsPerMin
        const last = lastDeliveryInstant(week.path, week, profile.position, speed)
        if (last === null || last + 1 >= week.closesAt) {
          continue
        }
        const contract = week.contracts[0]
        const contracts = new Map(
          week.contracts.map((candidate) => [
            candidate.id,
            {
              id: candidate.id,
              resourceId: candidate.template.resourceId,
              rewardPerUnit: candidate.terms.rewardPerUnit,
              demandUnits: candidate.terms.demandUnits,
              committedUnits: 0,
            },
          ]),
        )
        const deliveryWeek = { ...main.world.board.deliveryWeek(week), hasSuccessor: false }
        const lines = [{ side: 'deliver' as const, contractId: contract?.id ?? '', quantity: 1 }]
        const late = quoteDeliveryTrip(
          deliveryWeek,
          contracts,
          lines,
          profile.position,
          { speedUnitsPerMin: speed },
          last + 1,
        )
        const inTime = quoteDeliveryTrip(
          deliveryWeek,
          contracts,
          lines,
          profile.position,
          { speedUnitsPerMin: speed },
          last,
        )
        expect(late.ok ? null : late.refusal.code).toBe('cycler_out_of_reach')
        expect(inTime.ok).toBe(true)
        checked += 1
      }
    }
    // Every week has stations whose last instant comes before its end, or the loop shows nothing.
    expect(checked).toBeGreaterThanOrEqual(WEEKS)
    const natural = main.world.refusals.filter((refusal) => refusal.code === 'cycler_out_of_reach')
    for (const refusal of natural) {
      expect(refusal.action).toBe('deliver')
    }
  })

  it('draws every week a path between opposite sides, new each week and the same for the same seed', () => {
    const bounds = main.world.rules.contracts.worldBounds
    const weeks = weeksOf(main)
    for (const week of weeks) {
      const { direction, entry, exit } = week.path
      if (direction === 'west_to_east' || direction === 'east_to_west') {
        expect([entry.x, exit.x].sort((a, b) => a - b)).toEqual([bounds.minX, bounds.maxX])
      } else {
        expect([entry.y, exit.y].sort((a, b) => a - b)).toEqual([bounds.minY, bounds.maxY])
      }
    }
    for (let index = 1; index < weeks.length; index += 1) {
      expect(weeks[index]?.path).not.toEqual(weeks[index - 1]?.path)
    }
    const again = runEconomy(config, { weeks: 2, players: PLAYERS, policy: 'compete' })
    const other = runEconomy(config, {
      weeks: 2,
      players: PLAYERS,
      policy: 'compete',
      cyclerSeed: 'another-seed',
    })
    for (const week of weeksOf(again)) {
      expect(week.path).toEqual(weeks[week.index]?.path)
      expect(week.contracts.map((contract) => contract.committedUnits)).toEqual(
        weeks[week.index]?.contracts.map((contract) => contract.committedUnits),
      )
    }
    expect(weeksOf(other)[0]?.path).not.toEqual(weeks[0]?.path)
  }, 60_000)

  it('changes freighter time with position and nothing else: the two medium contractors are paid the same reward per unit', () => {
    const twins = ['contractor-medium-centre', 'contractor-medium-corner']
    for (const week of weeksOf(main)) {
      for (const contract of week.contracts) {
        for (const botId of twins) {
          for (const trip of main.world.deliveryTrips.filter(
            (candidate) => candidate.botId === botId,
          )) {
            for (const line of trip.lines.filter(
              (candidate) => candidate.contractId === contract.id,
            )) {
              expect(line.rewardCredits).toBe(line.quantity * contract.terms.rewardPerUnit)
            }
          }
        }
      }
      const times = mainReport.weeks[week.index]?.tripTimes.filter((line) =>
        twins.includes(line.botId),
      )
      expect(times?.map((line) => line.botId)).toEqual(twins)
    }
    const centre = mainReport.positions.find((line) => line.position === '5000,5000')
    const corner = mainReport.positions.find((line) => line.position === '150,150')
    expect(centre?.meanOutboundMinutes).toBeLessThan(corner?.meanOutboundMinutes ?? 0)
  })
})

describe('economy harness: the contract controller', () => {
  it('creates the contracts of the first week at their seed', () => {
    for (const run of [main, heldBack]) {
      const contracts = weeksOf(run)[0]?.contracts ?? []
      expect(contracts.length).toBe(run.world.rules.contracts.templates.length)
      for (const contract of contracts) {
        expect(contract.terms.rewardPerUnit).toBe(contract.template.controller.seedPriceCredits)
      }
    }
  })

  it('keeps reward and demand fixed in a week, and every reward between half and twice the reference value', () => {
    for (const run of [main, heldBack]) {
      for (const week of weeksOf(run)) {
        for (const contract of week.contracts) {
          const reference = run.world.rules.referenceValues.get(contract.template.resourceId) ?? 0
          const { minCredits, maxCredits } = contract.template.priceRange
          expect(minCredits).toBe(Math.ceil(reference / 2))
          expect(maxCredits).toBe(Math.floor(reference * 2))
          expect(contract.terms.rewardPerUnit).toBeGreaterThanOrEqual(minCredits)
          expect(contract.terms.rewardPerUnit).toBeLessThanOrEqual(maxCredits)
          for (const trip of run.world.deliveryTrips.filter(
            (candidate) => candidate.weekIndex === week.index,
          )) {
            for (const line of trip.lines.filter(
              (candidate) => candidate.contractId === contract.id,
            )) {
              expect(line.rewardCredits).toBe(line.quantity * contract.terms.rewardPerUnit)
            }
          }
        }
      }
    }
  })

  it('holds the step bound and the direction in every week', () => {
    for (const [run, report] of [
      [main, mainReport],
      [heldBack, heldBackReport],
    ] as const) {
      const weeks = weeksOf(run)
      for (let index = 1; index < weeks.length; index += 1) {
        for (const contract of weeks[index]?.contracts ?? []) {
          const before = weeks[index - 1]?.contracts.find(
            (candidate) => candidate.template.resourceId === contract.template.resourceId,
          )
          if (before === undefined) {
            throw new Error('a template lost its contract')
          }
          const p0 = before.terms.rewardPerUnit
          const step = contract.template.controller.maxStepPermille
          const reward = contract.terms.rewardPerUnit
          expect(reward).toBeLessThanOrEqual(Math.floor((p0 * step) / 1000))
          expect(reward).toBeGreaterThanOrEqual(Math.ceil((p0 * 1000) / step))
          const filled = before.filledAt !== null
          if (!filled) {
            expect(reward).toBeGreaterThanOrEqual(p0)
          } else {
            expect(reward).toBeLessThanOrEqual(p0)
          }
          const line = report.weeks[index - 1]?.contracts.find(
            (candidate) => candidate.resourceId === contract.template.resourceId,
          )
          if (line?.filledOnTarget) {
            expect(reward).toBe(p0)
          }
        }
      }
    }
  })

  it('settles from the sixth week on, from a seed too low and from a seed too high', () => {
    // Below the equilibrium: many players for the bots' supply, so the reward climbs to the top.
    // Above it: few players, so it falls to the bottom. In both the reward is at a limit, and the
    // contract is then repeated unchanged.
    const low = runEconomy(withSeeds(0.7), {
      weeks: WEEKS,
      players: { initial: 40, changesAtWeek: null, changed: 40 },
      policy: 'compete',
    })
    const high = runEconomy(withSeeds(1.5), {
      weeks: WEEKS,
      players: { initial: 2, changesAtWeek: null, changed: 2 },
      policy: 'compete',
    })
    for (const run of [low, high]) {
      const report = economyReport(run)
      const settled = report.weeks.slice(SETTLED_FROM_WEEK)
      for (const week of settled) {
        for (const contract of week.contracts) {
          expect(contract.filledOnTarget || contract.atLimit !== null).toBe(true)
          const first = settled[0]?.contracts.find(
            (candidate) => candidate.resourceId === contract.resourceId,
          )
          expect(contract.rewardPerUnit).toBe(first?.rewardPerUnit)
        }
      }
    }
    expect(
      economyReport(low)
        .weeks.at(-1)
        ?.contracts.every((line) => line.atLimit === 'max'),
    ).toBe(true)
    expect(
      economyReport(high)
        .weeks.at(-1)
        ?.contracts.every((line) => line.atLimit === 'min'),
    ).toBe(true)
  }, 120_000)

  it('changes the budget in proportion in the week the players change, the reward following only the week before', () => {
    const weeks = weeksOf(main)
    const changed = weeks[PLAYERS.changesAtWeek]
    const before = weeks[PLAYERS.changesAtWeek - 1]
    expect(changed?.countedPlayerDays).toBe(7 * PLAYERS.changed)
    expect(before?.countedPlayerDays).toBe(7 * PLAYERS.initial)
    for (const contract of changed?.contracts ?? []) {
      const previous = before?.contracts.find(
        (candidate) => candidate.template.resourceId === contract.template.resourceId,
      )
      if (previous === undefined || before === undefined) {
        throw new Error('the week before has no contract of the template')
      }
      expect(contract.terms.budgetCredits * PLAYERS.initial).toBe(
        previous.terms.budgetCredits * PLAYERS.changed,
      )
      expect(contract.terms.rewardPerUnit).toBe(
        nextReward(
          {
            rewardPerUnit: previous.terms.rewardPerUnit,
            demandUnits: previous.terms.demandUnits,
            committedUnits: previous.committedUnits,
            filledAfterMs: previous.filledAt === null ? null : previous.filledAt - before.opensAt,
          },
          contract.template.priceRange,
          contract.template.controller,
        ),
      )
    }
  })

  it('never issues more in a week than the sum of its budgets, and states both', () => {
    for (const report of [mainReport, heldBackReport]) {
      for (const week of report.weeks) {
        expect(week.issuedCredits).toBeLessThanOrEqual(week.budgetsCredits)
        expect(week.entries.get('contract_reward') ?? 0).toBe(week.issuedCredits)
      }
    }
    const text = formatReport(main, mainReport)
    expect(text).toContain('| week | opens      | DAU | cycler path')
    for (const week of mainReport.weeks) {
      const row = text.split('\n').find((line) => line.startsWith(`| ${String(week.index + 1)} `))
      expect(row).toContain(` ${week.budgetsCredits.toLocaleString('en-US')} `)
      expect(row).toContain(` ${week.issuedCredits.toLocaleString('en-US')} `)
    }
  })

  it('lets nothing but the demand limit the large contractor: it delivers more than half of a contract', () => {
    // In the main run every contract is filled, so the demand is what limits every contractor,
    // and the report states the share of the top contributor.
    expect(
      mainReport.weeks
        .flatMap((week) => week.contracts)
        .every((line) => line.fillRatio === 1 || line.topContributor !== null),
    ).toBe(true)
    // With few players the demand is small, and the large contractor takes most of it.
    const few = economyReport(
      runEconomy(config, {
        weeks: 2,
        players: { initial: 3, changesAtWeek: null, changed: 3 },
        policy: 'compete',
      }),
    )
    const shares = few.weeks.flatMap((week) =>
      week.contracts
        .filter((contract) => contract.topContributor?.botId === 'contractor-large')
        .map((contract) => contract.topContributor?.share ?? 0),
    )
    expect(Math.max(...shares)).toBeGreaterThan(0.5)
    // Over the main run it delivers more units than any other bot, and leads most of the boards.
    const byUnits = [...mainReport.bots].sort(
      (left, right) => right.unitsDelivered - left.unitsDelivered,
    )
    expect(byUnits[0]?.botId).toBe('contractor-large')
    const boards = mainReport.weeks.flatMap((week) => week.contracts)
    const led = boards.filter((line) => line.topContributor?.botId === 'contractor-large')
    expect(led.length).toBeGreaterThan(boards.length / 2)
  }, 60_000)

  it('pays the group that holds back no more than the budgets, and states what holding back gains', () => {
    for (const week of heldBackReport.weeks) {
      const paid = week.contracts.reduce((sum, contract) => sum + contract.paidCredits, 0)
      expect(paid).toBeLessThanOrEqual(week.budgetsCredits)
    }
    for (const report of [mainReport, heldBackReport]) {
      expect(report.contractors.units).toBeGreaterThan(0)
      expect(report.contractors.creditsPerUnit).toBe(
        report.contractors.credits / report.contractors.units,
      )
    }
    expect(formatReport(heldBack, heldBackReport)).toContain('Delivering bots received')
  })

  it('states for every template the weeks its reward spent at a limit', () => {
    for (const template of main.world.rules.contracts.templates) {
      expect(mainReport.weeksAtLimit.has(template.resourceId)).toBe(true)
    }
  })

  it('refuses the latecomer with contract_locked until its Trade Dock reaches the gate, and lets it deliver from then on', () => {
    const locked = main.world.refusals.filter(
      (refusal) => refusal.botId === 'latecomer' && refusal.code === 'contract_locked',
    )
    const delivered = main.world.deliveryTrips.filter((trip) => trip.botId === 'latecomer')
    expect(locked.length).toBeGreaterThan(0)
    expect(delivered.length).toBeGreaterThan(0)
    const firstDelivery = Math.min(...delivered.map((trip) => trip.launchedAt))
    expect(Math.max(...locked.map((refusal) => refusal.at))).toBeLessThan(firstDelivery)
    const after = main.world.refusals.filter(
      (refusal) =>
        refusal.botId === 'latecomer' &&
        refusal.action === 'deliver' &&
        refusal.at >= firstDelivery,
    )
    for (const refusal of after) {
      expect(['contract_demand_limit', 'cycler_out_of_reach', 'no_free_freighter']).toContain(
        refusal.code,
      )
    }
  })
})

describe('economy harness: the ledger', () => {
  it('sums to zero, moves the money supply only by faucets less sinks, and has no sink but hub_purchase and commission', () => {
    const { ledger } = main.world
    expect(ledger.balanceSum()).toBe(0)
    const sinkKinds = new Set(
      ledger
        .postings()
        .filter((posting) => ledgerEntryTag(posting.kind) === 'sink')
        .map((posting) => posting.kind),
    )
    expect([...sinkKinds].sort()).toEqual(['commission', 'hub_purchase'])
    for (const week of weeksOf(main)) {
      const atOpen = main.moneySamples.find((sample) => sample.at === week.opensAt)
      const atClose = main.moneySamples.find((sample) => sample.at === week.closesAt)
      expect((atClose?.moneySupply ?? 0) - (atOpen?.moneySupply ?? 0)).toBe(
        ledger.moneySupplyChangeBetween(week.opensAt, week.closesAt),
      )
    }
    expect(mainReport.moneyByDay.length).toBe(WEEKS * 7 + 1)
    expect(Number.isFinite(mainReport.moneyGrowthPerPlayerWeek)).toBe(true)
  })

  it('reports each week against sink_faucet_target when the config sets one, and the ratio alone otherwise, failing neither', () => {
    const target = main.world.rules.contracts.sinkFaucetTarget
    expect(target).not.toBeNull()
    for (const week of mainReport.weeks) {
      expect(week.targetCheck).not.toBeNull()
    }
    const outside = mainReport.weeks.filter((week) => week.targetCheck !== 'within')
    const text = formatReport(main, mainReport)
    expect(text).toContain(
      `sink_faucet_target: ${String(target?.minPermille)} to ${String(target?.maxPermille)}.`,
    )
    expect(text).toContain(outside.length === 0 ? 'Weeks outside it: none.' : 'Weeks outside it: ')

    const untargeted = configCopy()
    delete untargeted.contracts.sink_faucet_target
    const run = runEconomy(untargeted, { weeks: 1, players: PLAYERS, policy: 'compete' })
    const report = economyReport(run)
    expect(report.weeks[0]?.targetCheck).toBeNull()
    expect(report.weeks[0]?.ratioPermille).not.toBeUndefined()
    expect(formatReport(run, report)).toContain('The config sets no sink_faucet_target')
  }, 60_000)
})

/** The station position of a default bot. */
function positionOf(botId: string): Point {
  const profile = DEFAULT_BOTS.find((candidate) => candidate.id === botId)
  if (profile === undefined) {
    throw new Error(`no bot ${botId}`)
  }
  return profile.position
}
