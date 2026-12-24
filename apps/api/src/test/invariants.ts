import {
  cyclerPath,
  cyclerPosition,
  isAllowedMovement,
  ledgerEntryTag,
  LEDGER_ENTRY_KINDS,
  netWorthCalculator,
  portableDistanceUnits,
  quotePurchase,
  quoteSale,
  spotPrice,
  type AccountKind,
  type ContractTerms,
  type ContractWeek,
  type CyclerPath,
  type HubCommodityParameters,
  type LedgerEntryKind,
  type NetWorthValuation,
} from '@beltwork/domain'
import { expect } from 'vitest'
import type { ContractWeekRules } from '../application/contract/contract-rules.js'
import { db, pool } from '../db/client.js'
import { stationNetWorth, stations } from '../db/schema.js'
import { DrizzleStationNetWorthRecount } from '../infra/station-net-worth-recount.js'

/**
 * Invariants of roadmap section 3.2 read from the rows of the test database: the ledger
 * (ADR-0008), the hub stocks and their history (ADR-0009), the contracts and the delivery trips
 * (ADR-0011), the stored net worth of every station (ADR-0012) and the conservation of goods. Each check returns the violations it found, one
 * sentence each, so that one failure names every broken rule at once. The concurrency suite
 * (`routes/trade.concurrency.test.ts`) runs them all; route tests run the ledger check after their
 * own concurrent commits.
 */

/** Credits and units are `bigint` columns; every query below casts them to text and reads them here. */
function whole(value: string | number | null | undefined): number {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`expected a whole number, read ${String(value)}`)
  }
  return parsed
}

/**
 * The ledger of ADR-0008, sections 3, 4 and 7, and the bounds of roadmap section 3.2:
 *
 * - every ledger transaction sums to zero, and so does every entry kind inside it (each movement is
 *   two entries of one kind);
 * - every stored balance equals the sum of its account's entries;
 * - no wallet or transit balance is below zero (system accounts are exempt);
 * - every entry has a kind of `LEDGER_ENTRY_KINDS`, and moves credits only between the account
 *   kinds its tag allows (`isAllowedMovement`): so credits leave a player only through
 *   `hub_purchase` and `commission`, and a transfer stays with one player;
 * - the money supply, the sum of all wallet and transit balances, equals the faucet entries minus
 *   the sink entries.
 *
 * @returns The violations.
 */
export async function ledgerViolations(): Promise<string[]> {
  const violations: string[] = []
  const unbalanced = await pool.query<{ transaction_id: string; kind: string }>(
    `select transaction_id, kind from ledger_entries
     group by transaction_id, kind having sum(amount) <> 0`,
  )
  for (const row of unbalanced.rows) {
    violations.push(`ledger transaction ${row.transaction_id} does not sum to zero in ${row.kind}`)
  }
  const drifted = await pool.query<{ id: string }>(
    `select a.id from accounts a left join ledger_entries e on e.account_id = a.id
     group by a.id, a.balance having a.balance <> coalesce(sum(e.amount), 0)`,
  )
  for (const row of drifted.rows) {
    violations.push(`account ${row.id} has a balance that is not the sum of its entries`)
  }
  const negative = await pool.query<{ id: string }>(
    `select id from accounts where kind in ('wallet', 'transit') and balance < 0`,
  )
  for (const row of negative.rows) {
    violations.push(`player account ${row.id} is below zero`)
  }

  const entries = await pool.query<{
    transaction_id: string
    kind: string
    account_kind: AccountKind
    player_id: string | null
    amount: string
  }>(
    `select e.transaction_id, e.kind::text as kind, a.kind::text as account_kind, a.player_id,
            e.amount::text as amount
     from ledger_entries e join accounts a on a.id = e.account_id`,
  )
  const known = new Set<string>(LEDGER_ENTRY_KINDS)
  const movements = new Map<
    string,
    { kind: LedgerEntryKind; from: AccountKind[]; to: AccountKind[]; players: Set<string | null> }
  >()
  let faucets = 0
  let sinks = 0
  for (const entry of entries.rows) {
    if (!known.has(entry.kind)) {
      violations.push(`ledger entry kind ${entry.kind} has no tag`)
      continue
    }
    const kind = entry.kind as LedgerEntryKind
    const amount = whole(entry.amount)
    const key = `${entry.transaction_id}/${kind}`
    const movement = movements.get(key) ?? { kind, from: [], to: [], players: new Set() }
    ;(amount < 0 ? movement.from : movement.to).push(entry.account_kind)
    if (entry.account_kind === 'wallet' || entry.account_kind === 'transit') {
      movement.players.add(entry.player_id)
    }
    movements.set(key, movement)
    if (amount > 0 && ledgerEntryTag(kind) === 'faucet') {
      faucets += amount
    }
    if (amount > 0 && ledgerEntryTag(kind) === 'sink') {
      sinks += amount
    }
  }
  for (const [key, movement] of movements) {
    const allowed = movement.from.every((from) =>
      movement.to.every((to) => isAllowedMovement(movement.kind, from, to)),
    )
    if (!allowed) {
      violations.push(
        `ledger movement ${key} goes from ${movement.from.join('+')} to ${movement.to.join('+')}`,
      )
    }
    if (ledgerEntryTag(movement.kind) === 'transfer' && movement.players.size > 1) {
      violations.push(`transfer ${key} moves credits between two players`)
    }
  }

  const supply = await pool.query<{ supply: string }>(
    `select coalesce(sum(balance), 0)::text as supply from accounts
     where kind in ('wallet', 'transit')`,
  )
  const moneySupply = whole(supply.rows[0]?.supply)
  if (moneySupply !== faucets - sinks) {
    violations.push(
      `the money supply is ${String(moneySupply)}, but the faucets minus the sinks are ${String(faucets - sinks)}`,
    )
  }
  return violations
}

/** One row of `hub_trades`, as the replay reads it. */
type HistoryRow = {
  id: number
  kind: 'sale' | 'purchase' | 'retune'
  quantity: number
  totalCredits: number
  stockAfter: number
  spotPriceBefore: number | null
  spotPriceAfter: number
  previous: HubCommodityParameters | null
  occurredAt: number
}

/**
 * The hub stocks of ADR-0009, sections 2 and 4, and roadmap section 3.2. For every commodity row it
 * replays the `hub_trades` rows in commit order (`id`) through the domain's `quoteSale` and
 * `quotePurchase`, from the seed and with the parameters of each period: those a `retune` row
 * replaced until that row, and the commodity row's own after the last one, and the seed is the
 * `target_stock` of the first period (`P6-12`). Then:
 *
 * - every trade row has the total, the stock after and the spot price after the replay gives, and
 *   no sale took the stock above the `max_stock` of its period;
 * - a `retune` moves no stock, and its spot prices before and after are those of the two periods;
 * - the stored stock is a whole number of at least zero, equals the end of the replay, and equals
 *   the seed plus the units sold minus the units bought;
 * - the rows of a commodity are in time order in commit order;
 * - the sale and purchase lines of the trips to each hub are exactly its trade rows: as many, the
 *   same units and the same credits, per commodity and side;
 * - each hub's account paid, in `hub_sale` entries, the credits of the sale lines of the trips to
 *   it, and received their commissions and the credits of their purchase lines, so the ledger
 *   moved what the trades were priced at.
 *
 * @returns The violations.
 */
export async function hubViolations(): Promise<string[]> {
  const violations: string[] = []
  const commodities = await pool.query<{
    hub_id: string
    resource_id: string
    stock: string
    target_stock: string
    max_stock: string
    base_price: string
    elasticity: number
    spread: number
    hub_buys: boolean
  }>(
    `select hub_id, resource_id, stock::text, target_stock::text, max_stock::text,
            base_price::text, elasticity, spread, hub_buys
     from hub_commodities order by hub_id, resource_id`,
  )
  const history = await pool.query<{
    id: string
    hub_id: string
    resource_id: string
    kind: HistoryRow['kind']
    quantity: string
    total_credits: string
    stock_after: string
    spot_price_before: number | null
    spot_price_after: number
    previous_target_stock: string | null
    previous_max_stock: string | null
    previous_base_price: string | null
    previous_elasticity: number | null
    previous_spread: number | null
    previous_hub_buys: boolean | null
    occurred_at: Date
  }>(
    `select id::text, hub_id, resource_id, kind::text as kind, quantity::text,
            total_credits::text, stock_after::text, spot_price_before, spot_price_after,
            previous_target_stock::text, previous_max_stock::text, previous_base_price::text,
            previous_elasticity, previous_spread, previous_hub_buys, occurred_at
     from hub_trades order by hub_trades.id`,
  )
  const rowsByCommodity = new Map<string, HistoryRow[]>()
  for (const row of history.rows) {
    const key = `${row.hub_id}/${row.resource_id}`
    const rows = rowsByCommodity.get(key) ?? []
    rows.push({
      id: whole(row.id),
      kind: row.kind,
      quantity: whole(row.quantity),
      totalCredits: whole(row.total_credits),
      stockAfter: whole(row.stock_after),
      spotPriceBefore: row.spot_price_before,
      spotPriceAfter: row.spot_price_after,
      previous:
        row.kind === 'retune'
          ? {
              targetStock: whole(row.previous_target_stock),
              maxStock: whole(row.previous_max_stock),
              basePrice: whole(row.previous_base_price),
              elasticity: Number(row.previous_elasticity),
              spread: Number(row.previous_spread),
              hubBuys: row.previous_hub_buys === true,
            }
          : null,
      occurredAt: row.occurred_at.getTime(),
    })
    rowsByCommodity.set(key, rows)
  }

  for (const commodity of commodities.rows) {
    const key = `${commodity.hub_id}/${commodity.resource_id}`
    const current: HubCommodityParameters = {
      targetStock: whole(commodity.target_stock),
      maxStock: whole(commodity.max_stock),
      basePrice: whole(commodity.base_price),
      elasticity: commodity.elasticity,
      spread: commodity.spread,
      hubBuys: commodity.hub_buys,
    }
    const stored = whole(commodity.stock)
    if (stored < 0) {
      violations.push(`${key} has a stock below zero`)
    }
    violations.push(...replayCommodity(key, current, stored, rowsByCommodity.get(key) ?? []))
  }

  const lines = await pool.query<{
    hub_id: string
    resource_id: string
    side: string
    count: string
    units: string
    credits: string
  }>(
    `select t.hub_id, l.resource_id, l.side::text as side, count(*)::text as count,
            sum(l.quantity)::text as units, sum(l.total_credits)::text as credits
     from trade_trip_lines l join trade_trips t on t.id = l.trip_id
     where t.hub_id is not null group by 1, 2, 3 order by 1, 2, 3`,
  )
  const trades = await pool.query<(typeof lines.rows)[number]>(
    `select hub_id, resource_id, kind::text as side, count(*)::text as count,
            sum(quantity)::text as units, sum(total_credits)::text as credits
     from hub_trades where kind <> 'retune' group by 1, 2, 3 order by 1, 2, 3`,
  )
  if (JSON.stringify(lines.rows) !== JSON.stringify(trades.rows)) {
    violations.push(
      `the trip lines to the hubs (${JSON.stringify(lines.rows)}) are not the hub trades (${JSON.stringify(trades.rows)})`,
    )
  }

  type HubCredits = { hub_id: string; sales: string; commissions: string; purchases: string }
  const posted = await pool.query<HubCredits>(
    `select a.hub_id,
            coalesce(-sum(e.amount) filter (where e.kind = 'hub_sale'), 0)::text as sales,
            coalesce(sum(e.amount) filter (where e.kind = 'commission'), 0)::text as commissions,
            coalesce(sum(e.amount) filter (where e.kind = 'hub_purchase'), 0)::text as purchases
     from accounts a left join ledger_entries e on e.account_id = a.id
     where a.kind = 'hub' group by a.hub_id order by a.hub_id`,
  )
  const traded = await pool.query<HubCredits>(
    `select h.id as hub_id,
            coalesce(sum(l.total_credits) filter (where l.side = 'sale'), 0)::text as sales,
            coalesce(sum(l.commission_credits), 0)::text as commissions,
            coalesce(sum(l.total_credits) filter (where l.side = 'purchase'), 0)::text as purchases
     from hubs h left join trade_trips t on t.hub_id = h.id
     left join trade_trip_lines l on l.trip_id = t.id
     group by h.id order by h.id`,
  )
  if (JSON.stringify(posted.rows) !== JSON.stringify(traded.rows)) {
    violations.push(
      `the entries of the hub accounts (${JSON.stringify(posted.rows)}) are not the credits of the trip lines to the hubs (${JSON.stringify(traded.rows)})`,
    )
  }
  return violations
}

/** Replays the history of one commodity; see {@link hubViolations}. */
function replayCommodity(
  key: string,
  current: HubCommodityParameters,
  stored: number,
  rows: readonly HistoryRow[],
): string[] {
  const violations: string[] = []
  // The parameters in force before each row: a retune names those it replaced.
  const retunes = rows.filter((row) => row.kind === 'retune')
  let periodIndex = 0
  const parametersOfPeriod = (index: number): HubCommodityParameters =>
    retunes[index]?.previous ?? current
  const seed = parametersOfPeriod(0).targetStock
  let stock = seed
  let sold = 0
  let bought = 0
  let lastAt = Number.NEGATIVE_INFINITY
  for (const row of rows) {
    const parameters = parametersOfPeriod(periodIndex)
    if (row.occurredAt < lastAt) {
      violations.push(`${key} row ${String(row.id)} is earlier than the row before it`)
    }
    lastAt = row.occurredAt
    if (row.kind === 'retune') {
      periodIndex += 1
      const next = parametersOfPeriod(periodIndex)
      if (
        row.stockAfter !== stock ||
        row.spotPriceBefore !== spotPrice(parameters, stock) ||
        row.spotPriceAfter !== spotPrice(next, stock)
      ) {
        violations.push(`${key} retune ${String(row.id)} is not a change of parameters alone`)
      }
      continue
    }
    const quote =
      row.kind === 'sale'
        ? quoteSale(parameters, stock, row.quantity)
        : quotePurchase(parameters, stock, row.quantity)
    if (!quote.ok) {
      violations.push(
        `${key} ${row.kind} ${String(row.id)} of ${String(row.quantity)} units at stock ${String(stock)} breaks a stock limit`,
      )
      return violations
    }
    if (
      quote.totalCredits !== row.totalCredits ||
      quote.stockAfter !== row.stockAfter ||
      quote.spotPriceAfter !== row.spotPriceAfter
    ) {
      violations.push(
        `${key} ${row.kind} ${String(row.id)} stored ${String(row.totalCredits)} credits and stock ${String(row.stockAfter)}, the replay gives ${String(quote.totalCredits)} and ${String(quote.stockAfter)}`,
      )
    }
    if (row.kind === 'sale') {
      sold += row.quantity
      if (quote.stockAfter > parameters.maxStock) {
        violations.push(`${key} sale ${String(row.id)} took the stock above max_stock`)
      }
    } else {
      bought += row.quantity
    }
    stock = quote.stockAfter
  }
  if (stored !== stock) {
    violations.push(`${key} stores stock ${String(stored)}, the replay ends at ${String(stock)}`)
  }
  if (stored !== seed + sold - bought) {
    violations.push(
      `${key} stores stock ${String(stored)}, not its seed ${String(seed)} plus ${String(sold)} sold minus ${String(bought)} bought`,
    )
  }
  return violations
}

/** What a test knows a contract was created with. */
export type ExpectedContractTerms = Pick<
  ContractTerms,
  'rewardPerUnit' | 'demandUnits' | 'budgetCredits' | 'activePlayerDays'
>

/**
 * The contracts and their weeks, ADR-0011 and roadmap section 3.2:
 *
 * - every week's path is the one the config draws for it (`cyclerPath`), so it never changed;
 * - every contract's `committed_units` equals the sum of its contributions and the sum of its
 *   delivery lines, and never exceeds its demand;
 * - `filled_at` is set exactly when the contract is full, and is then the commit time of its last
 *   delivery, before `closes_at`;
 * - its reward lies in the price range of its template;
 * - its reward, demand, budget and active player days are the terms it was created with, for every
 *   contract that `expected` names;
 * - the credits of its delivery lines are its `committed_units` times its reward, never more than
 *   its budget, and each line pays its quantity times the reward; the credits of a week never
 *   exceed the sum of its budgets;
 * - the `contract_reward` entries of each contract account pay out exactly the credits of the
 *   contracts of its hub;
 * - nothing counted after `closes_at`: every contribution was reached and every delivery committed
 *   before it.
 *
 * @param rules The contract rules of the config, for the paths and the price ranges.
 * @param expected The terms of the contracts whose creation the test knows, by id.
 * @returns The violations.
 */
export async function contractViolations(
  rules: ContractWeekRules,
  expected: ReadonlyMap<string, ExpectedContractTerms>,
): Promise<string[]> {
  const violations: string[] = []
  for (const week of await readWeeks()) {
    const drawn = cyclerPath(rules.cyclerSeed, week, rules.worldBounds, rules.edgeMarginPermille)
    if (JSON.stringify({ entry: drawn.entry, exit: drawn.exit }) !== JSON.stringify(week.path)) {
      violations.push(`week ${week.id} stores another path than the config draws`)
    }
  }

  const contracts = await pool.query<{
    id: string
    hub_id: string
    resource_id: string
    contract_week_id: string
    closes_at: Date
    reward_per_unit: string
    demand_units: string
    budget_credits: string
    active_player_days: number
    committed_units: string
    filled_at: Date | null
    contributed: string
    contributors_last: Date | null
    delivered: string
    delivered_credits: string
    lines_off_reward: string
    last_commit: Date | null
    late_commits: string
  }>(
    `select c.id, c.hub_id, c.resource_id, c.contract_week_id, w.closes_at, c.reward_per_unit::text,
            c.demand_units::text, c.budget_credits::text, c.active_player_days,
            c.committed_units::text, c.filled_at,
            (select coalesce(sum(units), 0)::text from contract_contributions where contract_id = c.id)
              as contributed,
            (select max(reached_at) from contract_contributions where contract_id = c.id)
              as contributors_last,
            coalesce(sum(l.quantity), 0)::text as delivered,
            coalesce(sum(l.total_credits), 0)::text as delivered_credits,
            count(*) filter (where l.total_credits <> l.quantity * c.reward_per_unit)::text
              as lines_off_reward,
            max(t.launched_at) as last_commit,
            count(*) filter (where t.launched_at >= w.closes_at)::text as late_commits
     from contracts c
     join contract_weeks w on w.id = c.contract_week_id
     left join trade_trip_lines l on l.contract_id = c.id
     left join trade_trips t on t.id = l.trip_id
     group by c.id, w.closes_at`,
  )
  const paidByHub = new Map<string, number>()
  const weeks = new Map<string, { budgets: number; paid: number }>()
  for (const row of contracts.rows) {
    const name = `contract ${row.id}`
    const committed = whole(row.committed_units)
    const demand = whole(row.demand_units)
    const reward = whole(row.reward_per_unit)
    const budget = whole(row.budget_credits)
    const paid = whole(row.delivered_credits)
    if (committed !== whole(row.contributed) || committed !== whole(row.delivered)) {
      violations.push(
        `${name} has committed ${String(committed)} units, its contributions ${row.contributed} and its delivery lines ${row.delivered}`,
      )
    }
    if (committed > demand) {
      violations.push(`${name} has committed more than its demand`)
    }
    if ((row.filled_at !== null) !== (committed === demand)) {
      violations.push(
        `${name} has filled_at ${String(row.filled_at)} at ${String(committed)} of ${String(demand)} units`,
      )
    }
    if (row.filled_at !== null) {
      if (row.filled_at.getTime() !== row.last_commit?.getTime()) {
        violations.push(`${name} was filled at another time than its last delivery`)
      }
      if (row.filled_at.getTime() >= row.closes_at.getTime()) {
        violations.push(`${name} was filled after closes_at`)
      }
    }
    const template = rules.templates.find(
      (candidate) => candidate.hubId === row.hub_id && candidate.resourceId === row.resource_id,
    )
    if (
      template === undefined ||
      reward < template.priceRange.minCredits ||
      reward > template.priceRange.maxCredits
    ) {
      violations.push(`${name} pays a reward outside the price range of its template`)
    }
    const terms = expected.get(row.id)
    if (
      terms !== undefined &&
      (terms.rewardPerUnit !== reward ||
        terms.demandUnits !== demand ||
        terms.budgetCredits !== budget ||
        terms.activePlayerDays !== row.active_player_days)
    ) {
      violations.push(
        `${name} has the terms ${JSON.stringify({ reward, demand, budget, days: row.active_player_days })}, it was created with ${JSON.stringify(terms)}`,
      )
    }
    if (paid !== committed * reward || whole(row.lines_off_reward) > 0) {
      violations.push(`${name} paid ${String(paid)} credits for ${String(committed)} units`)
    }
    if (paid > budget) {
      violations.push(`${name} paid more than its budget`)
    }
    if (
      whole(row.late_commits) > 0 ||
      (row.contributors_last !== null && row.contributors_last >= row.closes_at)
    ) {
      violations.push(`${name} counted a delivery at or after closes_at`)
    }
    paidByHub.set(row.hub_id, (paidByHub.get(row.hub_id) ?? 0) + paid)
    const week = weeks.get(row.contract_week_id) ?? { budgets: 0, paid: 0 }
    weeks.set(row.contract_week_id, { budgets: week.budgets + budget, paid: week.paid + paid })
  }
  for (const [weekId, week] of weeks) {
    if (week.paid > week.budgets) {
      violations.push(`week ${weekId} issued more credits than the sum of its budgets`)
    }
  }

  const rewards = await pool.query<{ hub_id: string; paid: string }>(
    `select a.hub_id, coalesce(-sum(e.amount), 0)::text as paid
     from accounts a left join ledger_entries e on e.account_id = a.id
     where a.kind = 'contract' group by a.hub_id`,
  )
  for (const row of rewards.rows) {
    if (whole(row.paid) !== (paidByHub.get(row.hub_id) ?? 0)) {
      violations.push(
        `the contract account of ${row.hub_id} paid ${row.paid} credits, its contracts ${String(paidByHub.get(row.hub_id) ?? 0)}`,
      )
    }
  }
  return violations
}

/** A contract week as stored, with its path. */
async function readWeeks(): Promise<(ContractWeek & { id: string; path: CyclerPath })[]> {
  const result = await pool.query<{
    id: string
    opens_at: Date
    closes_at: Date
    entry_x: number
    entry_y: number
    exit_x: number
    exit_y: number
  }>('select id, opens_at, closes_at, entry_x, entry_y, exit_x, exit_y from contract_weeks')
  return result.rows.map((row) => ({
    id: row.id,
    opensAt: row.opens_at.getTime(),
    closesAt: row.closes_at.getTime(),
    path: { entry: { x: row.entry_x, y: row.entry_y }, exit: { x: row.exit_x, y: row.exit_y } },
  }))
}

/**
 * The trips, ADR-0009, section 5 and ADR-0011, section 7:
 *
 * - a trip has a hub and only sale and purchase lines, or a contract week and only delivery
 *   lines, never both;
 * - a delivery trip left inside its week and meets the cycler before `closes_at`, at the meeting
 *   point it stores, which is the cycler's position at `arrive_at` (`cyclerPosition`), and a
 *   freighter that left the station at the commit time covers the distance to it by `arrive_at`;
 * - every transit balance is what the player's trips on their outbound leg hold: for a trip to a
 *   hub its sale proceeds less their commissions and its purchases, if that is above zero, and
 *   for a delivery trip its rewards. A trip releases them when its arrival is settled, so a
 *   player with no trip on its way out has nothing in transit.
 *
 * @param freighterSpeedUnitsPerMin The freighter's speed of the config.
 * @returns The violations.
 */
export async function tripViolations(freighterSpeedUnitsPerMin: number): Promise<string[]> {
  const violations: string[] = []
  const mixed = await pool.query<{ id: string }>(
    `select t.id from trade_trips t join trade_trip_lines l on l.trip_id = t.id
     group by t.id, t.hub_id, t.contract_week_id
     having (t.hub_id is null) = (t.contract_week_id is null)
         or bool_or(l.side = 'deliver') and bool_or(l.side <> 'deliver')
         or bool_or(l.side = 'deliver') <> (t.contract_week_id is not null)`,
  )
  for (const row of mixed.rows) {
    violations.push(`trip ${row.id} mixes a hub and a delivery`)
  }

  const weeks = new Map((await readWeeks()).map((week) => [week.id, week]))
  const deliveries = await pool.query<{
    id: string
    contract_week_id: string
    meet_x: number
    meet_y: number
    launched_at: Date
    arrive_at: Date
    x: number
    y: number
  }>(
    `select t.id, t.contract_week_id, t.meet_x, t.meet_y, t.launched_at, t.arrive_at, s.x, s.y
     from trade_trips t join stations s on s.id = t.station_id
     where t.contract_week_id is not null`,
  )
  const speedPerMs = freighterSpeedUnitsPerMin / 60_000
  for (const trip of deliveries.rows) {
    const week = weeks.get(trip.contract_week_id)
    if (week === undefined) {
      violations.push(`delivery trip ${trip.id} names no week`)
      continue
    }
    const launchedAt = trip.launched_at.getTime()
    const arriveAt = trip.arrive_at.getTime()
    if (launchedAt < week.opensAt || arriveAt >= week.closesAt) {
      violations.push(`delivery trip ${trip.id} does not meet the cycler inside its week`)
      continue
    }
    const meetingPoint = { x: trip.meet_x, y: trip.meet_y }
    const position = cyclerPosition(week.path, week, arriveAt)
    if (position.x !== meetingPoint.x || position.y !== meetingPoint.y) {
      violations.push(`delivery trip ${trip.id} meets the cycler away from its position`)
    }
    const distance = portableDistanceUnits({ x: trip.x, y: trip.y }, meetingPoint)
    if (distance > speedPerMs * (arriveAt - launchedAt) + 1e-6) {
      violations.push(`delivery trip ${trip.id} cannot reach its meeting point by arrive_at`)
    }
  }

  const transit = await pool.query<{ id: string; balance: string; held: string }>(
    `select a.id, a.balance::text, coalesce(sum(o.held), 0)::text as held
     from accounts a
     left join stations s on s.player_id = a.player_id
     left join (
       select t.station_id,
              greatest(0, sum(case l.side when 'purchase' then -l.total_credits
                                          else l.total_credits - l.commission_credits end)) as held
       from trade_trips t join trade_trip_lines l on l.trip_id = t.id
       where t.phase = 'outbound' group by t.id
     ) o on o.station_id = s.id
     where a.kind = 'transit'
     group by a.id, a.balance having a.balance <> coalesce(sum(o.held), 0)`,
  )
  for (const row of transit.rows) {
    violations.push(
      `transit account ${row.id} holds ${row.balance} credits, its trips on their way out ${row.held}`,
    )
  }
  return violations
}

/**
 * The units of each resource that the trades and the deliveries keep track of: those in station
 * inventories, in hub stocks, on their way home on a trip that has not returned, and delivered to
 * a contract. A trade moves units between these places and a delivery moves them to the last, so
 * the totals do not change while nothing else (a factory, a rig, a burn) changes an inventory.
 *
 * @returns Units per resource, the resources in alphabetical order.
 */
export async function trackedUnits(): Promise<Record<string, number>> {
  const result = await pool.query<{ resource_id: string; units: string }>(
    `select resource_id, sum(units)::text as units from (
       select resource_key as resource_id, amount as units from station_inventory
       union all select resource_id, stock from hub_commodities
       union all select l.resource_id, l.quantity from trade_trip_lines l
         join trade_trips t on t.id = l.trip_id
         where l.side = 'purchase' and t.phase <> 'completed'
       union all select resource_id, quantity from trade_trip_lines where side = 'deliver'
     ) tracked group by resource_id order by resource_id`,
  )
  return Object.fromEntries(result.rows.map((row) => [row.resource_id, whole(row.units)]))
}

/**
 * The domain events: no handler failed. A handler that met a deadlock or any other error records it
 * on its row (`attempts`, `last_error`, `failed_at`) and is retried later, so a failure would not
 * reach the test otherwise.
 *
 * @returns The violations.
 */
export async function eventViolations(): Promise<string[]> {
  const failed = await pool.query<{ event_type: string; last_error: string | null }>(
    `select event_type, last_error from domain_events
     where attempts > 0 or last_error is not null or failed_at is not null`,
  )
  return failed.rows.map(
    (row) => `event ${row.event_type} failed: ${row.last_error ?? 'no error recorded'}`,
  )
}

/**
 * The stored net worth of ADR-0012, section 4: every station has one row of `station_net_worth`,
 * for its player, whose net worth and parts equal what `netWorthCalculator` counts from the
 * station's stored rows now, and whose `updated_at`, its last change, is not after the station's `last_simulated_at`. It holds
 * after every settle and command, since the settle writes the row from the state it saves; a test
 * that writes a station's rows directly breaks it until the next settle of that station.
 *
 * @param valuation The values to count at: those of the services that wrote the rows.
 * @returns The violations.
 */
export async function netWorthViolations(valuation: NetWorthValuation): Promise<string[]> {
  const netWorth = netWorthCalculator(valuation)
  const recount = new DrizzleStationNetWorthRecount(db)
  const stationIds = (await db.select({ id: stations.id }).from(stations)).map((row) => row.id)
  const stored = await recount.run((tx) => recount.readHoldings(tx, stationIds))
  const rows = new Map(
    (await db.select().from(stationNetWorth)).map((row) => [row.stationId, row] as const),
  )
  const violations: string[] = []
  for (const station of stored) {
    const row = rows.get(station.stationId)
    if (row === undefined) {
      violations.push(`station ${station.stationId} has no stored net worth`)
      continue
    }
    const expected = netWorth(station.holdings)
    const actual = {
      credits: row.credits,
      inventoryCredits: row.inventoryCredits,
      freighterCargoCredits: row.freighterCargoCredits,
      buildingsCredits: row.buildingsCredits,
      totalCredits: row.netWorth,
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      violations.push(
        `station ${station.stationId} stores the net worth ${JSON.stringify(actual)}, its rows count ${JSON.stringify(expected)}`,
      )
    }
    if (row.playerId !== station.playerId) {
      violations.push(`the net worth of station ${station.stationId} names another player`)
    }
    if (row.updatedAt.getTime() > station.lastSimulatedAt) {
      violations.push(
        `the net worth of station ${station.stationId} is dated ${row.updatedAt.toISOString()}, the station ${new Date(station.lastSimulatedAt).toISOString()}`,
      )
    }
  }
  return violations
}

/** Asserts that a list of violations is empty, naming each one. */
export function expectNoViolations(violations: readonly string[]): void {
  expect(violations, violations.join('\n')).toEqual([])
}

/**
 * The ledger invariants that every concurrent commit must keep ({@link ledgerViolations}).
 */
export async function expectLedgerConsistent(): Promise<void> {
  expectNoViolations(await ledgerViolations())
}
