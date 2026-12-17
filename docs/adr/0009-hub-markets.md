# ADR-0009: Hub markets

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (goods that only hubs sell and a floor under the commission become config
  values: sections 1, 2 and 7); 2026-12-15 (`P6-12`: a hub or a commodity removed from the config,
  and the parameters a `retune` row keeps: section 4); 2026-12-16 (what the balancing pass `P7-12`
  decided: sections 1 and 7); 2026-12-16 (`P7-07`: the guards of section 9 are built and recorded
  in ADR-0013: section 9); 2026-12-17 (the owner removed the caps per line and per player of
  ADR-0013: section 9)
- **Roadmap decision:** D9 (market mechanism), D10 (market geography), D11 (delivery of traded
  goods), D13 (guest accounts and trading), D19 (when the price of a trade is fixed), D20
  (recalling a committed trip), D21 (hub stock over time) and D22 (station building for trade)
- **Supersedes:** none
- **Superseded by:** none

## Context

The game design document promised a market shared by players, filled by NPCs from Mars and the Moon
when players are scarce. Until 2026-12-14 the roadmap planned it as a central order book in which
NPC market makers quoted from a price curve (D9 option c). On 2026-12-14 the owner replaced it with
NPC trading hubs on the map. This record states the resulting design in full, so that the pricing
module (`P6-11`), the hub state (`P6-12`), the trips (`P6-13`), the commands (`P6-05`) and the
harness (`P7-06`) can be checked against one text. It is the record of the roadmap's section 12,
"Hub market design".

The words are used as follows. A **hub** is an NPC trading post on the map. A **commodity** is a
resource that a hub trades. A **freighter** is the ship a station sends to a hub. A **trip** is one
freighter going to one hub and back. A **line** is one commodity of a trip, sold or bought.

### What exists today

Nothing of the market is built. There is no hub, no trip, no freighter and no currency: ADR-0008
describes the money side, which does not exist yet either. The map (`gameconfig/map.json`) holds
stations and asteroids in a 10,000 by 10,000 rectangle. Mining already flies rigs between a station
and an asteroid, and `travelDurationMs(distanceUnits, moveSpeedUnitsPerMin)` in
`packages/domain/src/mining/durations.ts` turns a distance and a speed per minute into whole
milliseconds, rounded up. `gameconfig/buildings.json` has no trade building, and
`gameconfig/resources.json` gives each resource a `base_value_credits` that nothing reads.

ADR-0003 already places the hub in the lock order (step 5) and states the rule this design rests on:
a station's settle may depend only on its own rows and on values fixed by an earlier command.

### What the owner decided

On 2026-12-14 the owner replaced the order book with hubs and decided D9, D10 and D11: each hub is an
automated NPC market, as in Guild Wars 1, with commodities priced from a curve of its own stock;
hubs are fixed map entities, each with its own commodity list and prices, operated by Mars or the
Moon; buying and selling both need a cargo trip between the station and the hub. The same day the
owner answered the questions the hub design raised (roadmap section 4):

1. **No stock drift (D21).** A hub's stock changes only through player trades, so volumes are
   consistent.
2. **No price floor and no price ceiling.** Instead, a hub stops buying a commodity when its stock
   reaches `max_stock` and stops selling it when the stock reaches zero.
3. **Consistent quantities.** Stocks are whole numbers, and a trip moves exactly the quantities the
   player confirmed.
4. **Hauling between hubs is ordinary play**, with no rule and no tuning of its own.
5. **No recall of a committed trip (D20).**
6. **Guests can trade (D13).**

D19 (the price is fixed at commit) and D22 (a Trade Dock building) are recommended defaults of the
roadmap that follow from these answers. One question is open: whether sale proceeds reach the wallet
when the freighter arrives at the hub, as this record decides, or at commit (roadmap section 4,
contract question 1, asked twice and not answered).

## Decision

### 1. Hubs and commodities

Hubs are fixed map entities defined in `gameconfig/hubs.json` (`P6-10b`): an id, a name, an
operator (Mars or the Moon), a position inside the world bounds and the list of commodities the hub
trades. A hub does not trade a commodity it does not list. For each commodity the config gives:

| Value          | Symbol   | Meaning                                                                          |
| -------------- | -------- | -------------------------------------------------------------------------------- |
| `target_stock` | `S0`     | The stock at which the spot price is the base price. Also the seed.              |
| `max_stock`    | `S_max`  | The stock at which the hub stops buying. `S0 < S_max`.                           |
| `base_price`   | `P0`     | The spot price at `S0`, in credits, a positive integer.                          |
| `elasticity`   | `k`      | How fast the price moves with the stock. `k > 0`.                                |
| `spread`       | `spread` | The gap between ask and bid, as a fraction of the spot price. `0 <= spread < 2`. |
| `hub_buys`     |          | Optional, default true. False: the hub sells the commodity and never buys it.    |

The current stock `S` is not config. It is runtime state in `hub_commodities`, a whole number of
units stored as `bigint`, seeded at `target_stock` by the world bootstrap. It changes only when a
player trade is committed (D21): a sale adds the units sold, a purchase removes the units bought.
A hub therefore adds no goods to the game and removes none. It holds its seed and what players sold
to it. The parameters differ from hub to hub, so one commodity has a different price at each hub,
and choosing where to haul is the trading game (D10). Base prices are set around the
`base_value_credits` of the resource, which `P6-10a` multiplies by 100 so that the cheapest unit is
worth about 100 credits.

**Amendment of 2026-12-15: goods that only hubs sell.** The game design document proposed goods made
by Mars or the Moon that players cannot produce and buy with credits, as a sink. The owner answered:
"all that these values are configureable and will be answered by the game design agent that is
planned in the roadmap". `P6-12` therefore adds `hub_buys` to the commodity config. A commodity
whose `hub_buys` is false is one the hub sells and never buys: the largest quantity the hub can
still buy of it is zero, and a sale line of it is refused with `commodity_not_traded`. A resource that no recipe makes and no
asteroid holds, listed only with `hub_buys` false, is a good that only hubs sell. Its stock only
falls from its seed, because nothing else changes a stock (D21), so the credits it takes in are
bounded by the seed. The balancing pass (`P7-12`) decides whether any such goods exist; the first
config has none. On 2026-12-16 the balancing pass decided to keep it so: no good is sold only by
hubs, because such a stock never comes back under D21 (`gameconfig/README.md`).

### 2. Price

All of this is one pure module, `packages/domain/src/hub` (`P6-11`). `exp` is the natural
exponential.

```text
spot(S)     = P0 * exp(k * (1 - S / S0))
bid(S)      = spot(S) * (1 - spread / 2)     what the hub pays per unit for a very small sale
ask(S)      = spot(S) * (1 + spread / 2)     what the hub charges per unit for a very small purchase
value(a, b) = (P0 * S0 / k) * (exp(k * (1 - a / S0)) - exp(k * (1 - b / S0)))      for a <= b
```

`value(a, b)` is the integral of `spot` from stock `a` to stock `b`. The spread is a fraction of the
spot price (`ask - bid = spread * spot`), so one value fits a cheap and an expensive commodity. A
line of quantity `q`, a whole number of units, is priced over the stock change it causes:

```text
the player sells q:  S -> S + q    proceeds   = floor((1 - spread / 2) * value(S, S + q))
the player buys q:   S -> S - q    cost       = ceil((1 + spread / 2) * value(S - q, S))
on a sale line                     commission = ceil(proceeds * commission_rate)
```

The commission rate comes from the station's Trade Dock level and the floor under it (section 7).
No commission is taken on a purchase.

**Volume moves the price.** The average price of a sale falls as `q` grows, and the next trader
starts from the new stock. With `P0 = 100`, `S0 = 10,000`, `k = 1` and `spread = 0.1`, selling 1,000
units at target stock pays `floor(0.95 * 95,162.58) = 90,404` credits, 90.40 per unit against a bid
of 95.00 for the first unit, and the spot price is 90.48 afterwards. Buying 1,000 units at target
stock costs `ceil(1.05 * 105,170.92) = 110,430` credits.

**Path independence.** `value(a, c) = value(a, b) + value(b, c)`, and the stock is a whole number
that only trades move. So selling `q` in one line or in several parts moves the stock to the same
place and has the same real-valued total. Time plays no part: the parts may be an hour apart, and as
long as nobody else trades in between they pay what they would pay at one instant.

**Rounding favours the hub, once per line.** Proceeds are rounded down and costs up. Since
`floor(x) + floor(y) <= floor(x + y)` and `ceil(x) + ceil(y) >= ceil(x + y)`, a line cut into `n`
parts never pays more and never costs less than the single line, and differs from it by at most
`n - 1` credits. Splitting a trade can only lose.

**No profitable round trip.** For one hub commodity, take all players together and define

```text
W    = credits + P0 * units held + D(S)
D(S) = integral of (P0 - spot(s)) ds from S0 to S
```

`D(S0) = 0`, and `D` is positive everywhere else, because `spot` is above `P0` below `S0` and below
it above `S0`. A sale of `q` at zero spread and without rounding raises the credits by
`value(S, S + q)`, lowers `P0 * units` by `P0 * q` and raises `D` by `P0 * q - value(S, S + q)`, so
`W` does not change. The same holds for a purchase. The spread, the commission and the rounding only
lower `W`, and nothing else moves `S` (D21). So `W` never rises, and from a hub at target stock:

```text
credits gained <= P0 * net units delivered to the hub - D(S) <= P0 * net units delivered to the hub
```

A set of trades that returns the same number of units, by one account or by several working
together, with any waiting in between, gains nothing and loses the spread on the value traded. A
player gains only by delivering goods to a hub, or by trading toward `S0` after other players moved
the stock away from it. That is the trading game the design wants.

**Stock limits.** No trade takes a stock below zero or above `S_max`. A sale line with
`S + q > S_max` and a purchase line with `q > S` are refused with `hub_stock_limit`, and the error
gives the largest quantity that fits: `max(0, S_max - S)` for a sale, `S` for a purchase. A quote
reports the same two numbers. The line is refused as a whole and never filled in part, so a trip
always moves the quantities the player confirmed (the owner's answers 2 and 3). There is no price
floor and no price ceiling in the config. The limits bound the price by themselves: the spot price
lies between `P0 * exp(k * (1 - S_max / S0))` and `P0 * exp(k)`. The least a hub ever pays for a
unit is the bid at `S_max`, and the most it ever charges is the ask at a stock of zero. With the
numbers above and `S_max = 20,000` these are 34.95 and 285.42 credits. These two, not the spot
values, are the price range that the API and the UI show.

**What a hub can pay out is bounded.** Proceeds are at most `(1 - spread / 2)` times the value of the
stock interval sold into, and costs at least `(1 + spread / 2)` times the value bought out, so over
any sequence of trades from a hub at target stock all players together gain at most
`(1 - spread / 2)` times the integral of `spot` from `S0` to the final stock. The stock never exceeds
`S_max`, so the gain from one commodity is at most

```text
(1 - spread / 2) * value(S0, S_max)  <  P0 * S0 / k
```

however long the players trade. With the numbers above it is about 600,500 credits. Beyond it,
credits only come back to the hub, because goods bought back cost more than the hub paid for them. A
hub is therefore not a renewable source of credits, and trading is a sink through the spread and
the commission. The renewable source is the delivery contracts (ADR-0008, section 7; ADR-0011).

**Hauling between hubs is two ordinary trades.** A player buys at hub A on one trip and sells at hub
B on another. Nothing treats this as a special case and nothing is tuned for it. `W` is per hub, so
the haul pays when the price at B is far enough above the price at A to cover both spreads and the
commission. Each haul raises the price at A, lowers it at B and moves units from one stock to the
other.

**Number types.** Goods, credits and hub stocks are whole numbers (D3, ADR-0008), and stock
arithmetic is exact. Only the price is evaluated in floating point, and its result is rounded to
whole credits at once. `value` is computed as

```text
value(a, b) = (P0 * S0 / k) * exp(k * (1 - b / S0)) * expm1(k * (b - a) / S0)
```

which does not cancel for a small trade. The evaluation error is many orders of magnitude below one
credit, but not zero: a real-valued total that lies within that error of a whole number can round to
either side. The splitting bound and the bounds above therefore allow one more credit per line in
that case, and `P6-11` exports the error bound its tests use. The same stock and the same line always
give the same total.

The commission is the ceiling of the exact product of the proceeds and the rate, with the rate taken
as the decimal the config writes. The product is evaluated in floating point, so a product that lies
within its rounding error of a whole number counts as that whole number: 100 credits at a rate of
0.07 pay a commission of 7, although the floating-point product is just above 7.

### 3. The price is fixed at commit, and the stock counts cargo in transit (D19)

Committing a trip prices every line under the hub lock and moves the hub's stock in the same
transaction: up by the units sold, down by the units bought. The stored stock is therefore always
the effective stock, cargo on its way included, and there is no second number. The price of a line
is final at commit, and the arrival of the freighter changes nothing at the hub.

- What a player sees before a commit (the prices on the map and on the market page, and a quote for
  exact quantities) is an estimate. It reads the hub without a lock and binds nobody. It stays exact
  for as long as nobody trades that commodity at that hub, because a price does not move with time
  (D21).
- Each line of a commit carries `limit_total_credits`: the least proceeds the player accepts for a
  sale, the highest cost for a purchase. The commit prices every line again under the hub lock. If
  any line is worse than its limit, the whole trip is refused with `price_moved` and the fresh
  quote, and nothing is written. A player never gets a worse price than the one accepted. The client
  sets the limit with some room above zero (`P7-04`), because another player's commit can move the
  price between the quote and the commit.
- A trip is all or nothing: every line is priced and written, or none is.

### 4. Stock over time (D21)

Nothing happens to a hub between two trades. A commodity row stores `stock` and no clock. There is no
hub settle, no tick and no event. A commit reads the stock under the hub lock, applies its lines and
writes the new stock. A read (the map, the market page, a quote) returns the stored stock and writes
nothing. A hub's stock depends only on the trades made, never on when they were made or on who
looked at it.

**Changing the parameters of a live hub.** A config change (tuning in `P8-08`, or any later one) may
change `target_stock`, `max_stock`, `base_price`, `elasticity` or `spread` of a commodity whose
stock already exists. The stock is a number of goods, so it is never converted, reset or cut. The new
parameters apply to the unchanged stock from the next trade on, and the price steps at the change.
If the new `max_stock` is below the current stock, the hub buys none of that commodity until
purchases bring the stock below it, and nothing is removed. Each commodity row stores the parameters
last applied. When the world bootstrap finds that the config differs, it stores the new ones under
the hub lock and writes a `retune` row to `hub_trades` with the spot price before and after, so that
the price history shows the step (`P6-12`). The bounds of section 2 are stated for one set of
parameters: they hold between two changes, once the stock is inside the new limits. A change of
parameters is an act of the operator and is checked with the harness (`P7-06`) before it ships.

**Amendment of 2026-12-15: a hub or a commodity removed from the config (`P6-12`).** The decision
above says what a changed value does and not what a removed entry does. A hub's stock is goods that
players sold to it, and its account holds credits of the ledger, so neither is deleted: a hub or a
commodity that leaves `hubs.json` keeps its rows, its stock and its account as they are. From the
moment the API runs with the new config it is not listed by any route and not traded: a line of a
removed commodity is refused with `commodity_not_traded`, like a commodity the hub never listed,
and a removed hub is no destination. A trip committed
before the removal is not affected, because its price and its times were fixed at commit (section
3). When the entry is added again, the next world bootstrap finds the rows: the stock is the one
that was kept, and parameters that differ from the stored ones are a retune like any other. Nothing
is seeded twice, so removing an entry and adding it again creates no goods (D21). The alternative,
deleting the rows, would destroy goods and break the references of `hub_trades`, of the ledger and
of past trips.

**Amendment of 2026-12-15: a `retune` row keeps the parameters it replaced (`P6-12`).** A commodity
row stores only the parameters last applied, so a retune would otherwise erase the ones before it,
and the trades of an earlier period could not be priced again. Each `retune` row therefore stores,
beside the two spot prices, the six parameters it replaced (`previous_target_stock`,
`previous_max_stock`, `previous_base_price`, `previous_elasticity`, `previous_spread`,
`previous_hub_buys`). The parameters of every period follow: those of the trades before a `retune`
row are the ones that row keeps, and those after the last `retune` are on the commodity row. The
seed of a commodity is the `previous_target_stock` of its first `retune`, or its `target_stock`
when it has none. The invariant suite (`P6-09`) replays the trade rows through the pricing module
with them.

### 5. Trips (D11, D20)

A station needs a Trade Dock and a free freighter (section 7). A trip goes to one hub. Its outbound
leg carries the goods sold and its return leg the goods bought, each up to the freighter's
`cargo_units`. A commodity appears at most once in a trip. A trip to a hub carries no delivery to a
contract: a delivery is a trip of its own to the Aldrin Cycler (ADR-0011, section 7), and a request
that mixes the two is refused with `trip_mixed_destination`. One leg lasts
`travelDurationMs(distance(station, hub), freighter speed)`, so

```text
arrive_at = commit time + leg
return_at = arrive_at + leg
```

Both are fixed at commit and stored on the trip row, which the station owns.

| When        | Sale lines                                                         | Purchase lines                                                           |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Commit      | Goods leave the inventory. The net proceeds are posted to transit. | The cost is paid: first from this trip's proceeds, then from the wallet. |
| `arrive_at` | The proceeds left in transit move to the wallet.                   | Nothing.                                                                 |
| `return_at` | Nothing.                                                           | Goods enter the inventory, above storage capacity too (D7).              |

The freighter is free again at `return_at`, with or without return cargo. The steps at `arrive_at`
and `return_at` are rules of `simulateStation` and terms of `nextChangeAt` (`P6-13`). They read only
the trip rows and the player's own two accounts, so the settle stays station-local
(ADR-0003, section 6) and a player who is away gets the same result at the same times, with or
without the worker.

A committed trip cannot be recalled (D20, decided by the owner). A free recall would let a player
move a price with cargo that never arrives. A mistake is undone by the opposite trade, which costs
the spread. Nothing can be lost on the way: no other player and no later price can change what a
committed trip brings. A purchase is refused with `storage_full` when its goods, together with
freight already on its way back, would not fit in the storage at commit.

Guests trade like any player (D13). A trade is only ever against a hub's curve, so there is no
resting order to park for an accomplice and no counterparty to favour, and value moved between two
accounts through a hub costs the spread and happens in the open.

### 6. Ledger entries of a trip

ADR-0008 defines the accounts, the entry kinds and their tags. A trip uses the player's wallet and
transit accounts and the hub's account. At commit, one balanced ledger transaction posts, in this
order and only for the lines the trip has:

1. `hub_sale`: hub to transit, the gross proceeds of the sale lines;
2. `commission`: transit to hub, the commission of the sale lines;
3. `hub_purchase`: transit to hub, the part of the purchase cost that the net proceeds cover;
4. `hub_purchase`: wallet to hub, the rest of the cost.

At `arrive_at` the settle posts `transit_release`, transit to wallet, for what the trip left in
transit, dated `arrive_at`. The trip records on each line its final total and its commission, so the
release needs nothing but the trip and the two accounts.

### 7. Trade Dock (D22)

The station building that the game design document called "Trading hub" until 2026-12-14 is named
Trade Dock, so that "hub" always means the map entity. A station needs it to trade. Its config in
`buildings.json` (`P6-07`) gives the freighter (`operational_rules.freighter`: `cargo_units` and
`move_speed_units_per_min`) and, per level, `max_active_freighters` and `commission_rate`. A higher
level gives more freighters and a commission that never rises. Like every building it costs
resources and time, never credits (ADR-0008). The commission rate of a sale is the larger of the
level's `commission_rate` and `min_commission_rate`, a top-level value of `gameconfig/hubs.json`
(see the amendment below). It is not part of the pre-built core of a new station
(D14), and its first level is priced so that a new player reaches it in the first session. The
alternative, no building and one freighter for every station, is D22 option (b), and the owner has
not confirmed the choice.

As built by `P6-07`: the Trade Dock is the one building with `operational_rules.freighter`, and
`hubs.json` names its two stats, `freighter_slot_stat` (`max_active_freighters`, in the stepped form
of `level_scaling`) and `commission_rate_stat` (`commission_rate`), the way `asteroids.json` names
`rig_slot_stat`, so no building id is written in code. The reference rules `trade-dock-defined`,
`trade-dock-scales-its-stats` and `building-costs-hold-no-credits` refuse at boot a config with no
dock or two, a dock without the two stats, a commission outside `[0, 1)` or one that rises with the
level, and a building cost in credits. `packages/domain/src/hub/trade-dock.ts` reads the rules
(`tradeDockRulesFromCatalog`) and gives the level of a station's dock (`stationTradeDockLevel`, zero
without a built dock), the freighters of a level (`maxActiveFreighters`) and the rate of a sale
(`saleCommissionRate`). The first-hour scenario of `P2-07` checks that a new player builds level 1
within 22 minutes, after the refinery (the budget was 25 minutes before the balancing pass `P7-12`).

**Amendment of 2026-12-15: a floor under the commission.** The game design document asked for a
commission that never falls below a few percent. The owner answered, with the same words as in
section 1, that it is a config value. `P6-07` adds `min_commission_rate` to `gameconfig/hubs.json`,
in `[0, 1)`, with the working value 0 (no floor), and the domain function that gives the rate of a
sale applies it. The balancing pass (`P7-12`) sets its value. On 2026-12-16 it set the floor to 0.03
and the rate of the Trade Dock to 7.5 percent at level 1, less half a point per level, which reaches
the floor at level 10.

### 8. Locks

The commit of a trip runs in one transaction, in the lock order of ADR-0003:

1. Lock the own station row (`withStationLock`) and settle it.
2. Check the command against the settled station: Trade Dock, free freighter, cargo capacity,
   inventory, storage room.
3. Lock the hub row (`withHubLock`: `SELECT ... FOR NO KEY UPDATE` on `hubs`). This is step 5 of the
   order of ADR-0003. The lock covers the hub's commodity rows and the hub's account. A transaction
   locks at most one hub, and never a hub and a contract week together.
4. Read the traded commodity rows, price every line, and check the stock limits, the price limits
   and the wallet.
5. Write the commodity rows, the inventory, the trip and its lines, the ledger transaction, one
   `hub_trades` row per line and the journal entry. Then finish the station settle: save the station
   row and rewrite the wake row.

This record confirms the place of the hub and of the ledger in the order. The hub row stands at step
5 of ADR-0003, where a contract week stands for a delivery. The hub account is written only under
its hub lock, so writing it never waits. The other system accounts (the contract accounts and the
treasury) stand at step 6 and are locked in ascending id (ADR-0008, section 6). A trade at a hub
touches none of them. The rows written in step 5 after the hub lock that the station lock covers (the
station row, the wake row, the inventory, the trip, the player's accounts) may be written at any
point (ADR-0003, section 5).

The commodity rows are read in step 4, by a statement that starts after the hub lock was granted.
Postgres runs these transactions at its default isolation level, read committed, which takes a new
snapshot for each statement, so step 4 always sees the stock that the previous holder of the hub
lock committed.

No transaction involves two stations or two hubs. Two players trading at the same hub wait for each
other on the hub row only, each holding its own station lock, so they cannot deadlock. The second is
priced on the stock the first one left. The world bootstrap is the one thing that locks a hub row
without a station: when it stores changed parameters (section 4), it holds no station lock.

As built by `P6-05`: the commit is `commitTradeTripForPlayer` (`apps/api/src/application/trade/`),
an idempotent station command. Steps 2 to 4 run in the preparation of the command, after the settle
and before the command, and the wallet is checked by the domain command `commitTradeTrip`, which
needs the price. Step 5 writes the inventory, the trip, its lines and the ledger transaction through
the station repository's save, then the commodity rows, the `hub_trades` rows and the journal entry,
all before the transaction commits. The ledger locks the accounts of the transaction last, in ascending
id; the hub account never makes it wait, since only the holder of the hub lock writes it. The quote route (`POST /v1/hubs/:hubId/quotes`) prices the same lines
without a lock and writes nothing.

### 9. Why this resists manipulation

- _Racing a freighter._ The price is final at commit, so nobody can sell ahead of a freighter that is
  on its way, and nobody can push the price just before it lands and push it back after.
- _Stale prices._ The stock moves at commit, so the price every player sees already counts all cargo
  in transit. Ten players cannot all aim at the same high price and all receive it.
- _Fake pressure._ A commit is binding (D20) and delivery is certain, so a stock that counts cargo in
  transit cannot be inflated with cargo that will be withdrawn.
- _Estimate against execution._ The limit on each line bounds the difference (section 3).
- _Wash trading and second accounts._ There is no trade between players. Every trade is on the hub's
  curve, a round trip loses the spread (section 2), and goods moved from one account to another
  through a hub can be bought by anyone else on the way.
- _Many players selling at one hub._ This is the game, not abuse: the price there falls for
  everyone and other hubs become the better destination. At `max_stock` the hub stops buying. The
  price rises again when players buy there.
- _Size._ A line is limited by the freighter's cargo and by the stock limits. Trips are limited by
  the number of freighters and the travel time.
- _Cornering a commodity._ A rich player can buy a commodity until the hub has none, and every other
  buyer then gets `hub_stock_limit` until somebody sells. It costs the cornering player the highest
  prices, the goods sell back only at a loss, and an empty hub pays its best price to the first
  seller. But it breaks the cozy pillar (no loss caused by other players) for anyone who needs that
  commodity. D17 makes sure that no station depends on a purchase to recover.

Amendment of 2026-12-16 (`P7-07`). The two caps named above are built, with a refusal of a sale that
would pay nothing (`zero_proceeds`) and a rate limit on the quote and commit routes.
[ADR-0013](0013-market-abuse-guards.md) records them, their config (`market_guards` of `hubs.json`)
and the full threat model of the market and the contracts. Nothing in this record changes.

Amendment of 2026-12-17. The owner removed the two caps before accepting ADR-0013: the limits of
the market come from its design (the curve, the stock limits, and the freighters' cargo, number and
travel time), not from refusals of their own. `trade_size_limit`, `player_buy_limit` and the
`market_guards` block are gone; `zero_proceeds` and the rate limit stay. Cornering is accepted
([ADR-0013](0013-market-abuse-guards.md), sections 1 and 2).

### 10. Worked example: one trip that sells and buys

The values below are illustrative and are not the config of `P6-10b` and `P6-07`. A Moon hub,
`moon_relay`, stands at (6000, 4000). It trades `metal_plates` with `P0 = 500`, `S0 = 2,000`,
`S_max = 4,000`, `k = 1` and `spread = 0.1`, and `water` with `P0 = 100`, `S0 = 10,000`,
`S_max = 20,000`, `k = 0.5` and `spread = 0.1`. Both stocks are at their targets. Player Ada's
station stands at (3300, 400), 4,500 units from the hub. Its Trade Dock gives one free freighter
with 500 cargo units at 300 units per minute and a commission rate of 0.05. Ada's wallet holds 10,000
credits and her transit account 0.

At 10:00:00 UTC Ada commits a trip: sell 100 `metal_plates` with a limit of 46,000 credits, buy 200
`water` with a limit of 21,500 credits.

1. The API takes Ada's station lock and settles the station to 10:00:00. Nothing else is due.
2. It checks the station: the Trade Dock exists, a freighter is free, 100 units go out and 200 come
   back (both at most 500), the inventory holds 100 plates, and 200 water fit in the storage with
   the freight already on its way back.
3. It takes the hub lock on the `hubs` row of `moon_relay`. Nobody else holds it.
4. It reads the two commodity rows and prices the lines:
   - sale: `value(2000, 2100) = 48,770.58`, proceeds `floor(0.95 * 48,770.58) = 46,332`, at least
     the limit of 46,000; commission `ceil(46,332 * 0.05) = 2,317`; net proceeds 44,015;
   - purchase: `value(9800, 10000) = 20,100.33`, cost `ceil(1.05 * 20,100.33) = 21,106`, at most
     the limit of 21,500. The net proceeds cover it, so the wallet is not drawn on.
5. It writes:
   - `hub_commodities`: `metal_plates` 2,000 to 2,100 (spot 475.61), `water` 10,000 to 9,800
     (spot 101.01);
   - `station_inventory`: `metal_plates` minus 100;
   - `trade_trips`: hub `moon_relay`, launched 10:00:00, `arrive_at` 10:15:00 and `return_at`
     10:30:00, since one leg is `travelDurationMs(4500, 300) = 900,000` ms;
   - two `trade_trip_lines`: sale of 100 plates for 46,332 with commission 2,317, purchase of 200
     water for 21,106;
   - one ledger transaction of three movements: `hub_sale` hub to transit 46,332; `commission`
     transit to hub 2,317; `hub_purchase` transit to hub 21,106. Its postings sum to zero. Transit
     now holds 22,909, the wallet still 10,000, and the hub account is 22,909 lower;
   - two `hub_trades` rows with the stock and spot price after each line;
   - the journal entry for the trip;
   - the station row, and the wake row moved to 10:15:00, the trip's `arrive_at`.

The transaction commits and releases both locks. At 10:15:00 the wake event, or Ada's first request
after it, settles the station: `transit_release` moves 22,909 from transit to the wallet, which now
holds 32,909, with an entry dated 10:15:00, and the wake row moves to 10:30:00. At 10:30:00 the 200
water enter the inventory and the freighter is free. Neither step reads or locks the hub.

### 11. Worked example: two players at the same hub at the same instant

Just after Ada's trip, the `metal_plates` stock of `moon_relay` is 2,100. Bea and Cal both ask for a
quote to sell 100 plates and both get 44,072 credits (`floor(0.95 * value(2100, 2200))`). Both commit
at 11:00:00.000, from their own stations.

1. Each request takes its own station lock and settles its own station. The two stations are
   different, so neither waits.
2. Both pass the station checks.
3. Both ask for the hub lock on `moon_relay`. Bea's request is first and gets it. Cal's request waits
   on the `hubs` row, still holding his own station lock and nothing else.
4. Bea's commit prices her line on a stock of 2,100: proceeds 44,072, as quoted. It writes the stock
   2,200 and her trip, and commits. Her station lock and the hub lock are released.
5. Cal's request gets the hub lock. Its read of the commodity row is a new statement, so it sees
   Bea's stock of 2,200. His line is priced on it: `floor(0.95 * value(2200, 2300)) = 41,922`.
   - If Cal's limit is 43,190 (2 percent below his quote, rounded down), the line is worse than its
     limit. The trip is refused with `price_moved` and the fresh quote of 41,922. The transaction
     rolls back, with the settle of Cal's station, and no row is written. Cal can commit again with
     a new limit.
   - If Cal's limit is 41,000, the line is accepted at 41,922, the stock becomes 2,300, and Cal's
     trip is written like Ada's.

Neither player waited for the other's station, and the only shared row was the hub, taken by both
after their own station: no cycle can form. Cal never received a worse price than the limit he set,
and the order of the two commits decided who sold at the higher price, as at any market.

## Consequences

- **The market is a pure function of stock.** `P6-11` can test every rule of section 2 with
  fast-check before any table exists, and the API, the web estimate and the harness call the same
  functions.
- **A hub never needs a settle, a tick or an event.** Its state is the stored stock, and a read is a
  plain select.
- **Hub rows are contention points.** All trades at one hub queue on its row, each for one short
  transaction. Different hubs, and deliveries to the cycler, run in parallel.
- **Prices do not recover by themselves.** A commodity that everyone sells stays cheap at that hub
  until someone buys there, which is the owner's decision (D21). The harness (`P7-06`) shows where
  stocks drift, and tuning changes the parameters (section 4).
- **What players can gain from hub trading alone is bounded per commodity.** The money that keeps
  the game going comes from the contracts (ADR-0011).
- **Follow-up work:** `P6-10a` (price scale), `P6-10b` (hub config), `P6-10c` (hub distance in
  placement), `P6-11` (pricing), `P6-12` (hub state), `P6-07` (Trade Dock), `P6-13` (trips in the
  settle), `P6-05` (commands and routes), `P6-08` (price history), `P6-09` (concurrency and
  invariants), `P7-04` and `P7-09` (market page, hubs on the map), `P7-07` (abuse guards).
- **Rules every later change must respect:**
  - price only with the functions of `packages/domain/src/hub`, and never round more than once per
    line;
  - move a hub stock only in a trip commit, under `withHubLock`, and never in a settle or a read;
  - lock at most one hub per transaction, after the station, and never together with a contract
    week;
  - never fill a line in part;
  - fix every outcome of a trip at commit and store it on the trip row.
- **Open question.** If the owner decides that sale proceeds are paid at commit (roadmap section 4,
  contract question 1), the transit account and `transit_release` stay, and the release moves to
  the commit. Section 5 and section 6 change, and nothing else.

## Alternatives considered

**A central order book between players (D9 option a).** The design that the GDD implied. Each trade
needs a counterparty, so an empty world has no market. Wash trading and accomplices are possible, and
fills would deliver goods into another player's station, which breaks the rule of one station per
transaction (ADR-0003).

**An order book with NPC market makers (D9 option c).** The roadmap's default until 2026-12-14. NPCs
quote from a price curve and post orders that need a wake event per book. It keeps the matching
engine, the escrow and the delivery inbox, and adds NPC rules on top. The owner chose hubs: every
trade is between one player and one hub, and none of those parts is needed.

**One global exchange (D10 option a).** One price per commodity and no geography. Choosing where to
haul is the trading game the owner asked for.

**Instant delivery (D11 option a).** A trade would settle at once. The owner decided that buying and
selling both need a cargo trip.

**Price on arrival at the hub (D19 option b).** The price a player sees at commit would not be the
price paid, a player could sell ahead of a freighter on its way, and the arrival would have to lock
the hub from inside a settle, which ADR-0003 forbids.

**A recall that reverses the trade at its fixed price, or prices it again (D20 options b and c).** The
first lets a player move a price with cargo that never arrives. The second makes the recall a trade
of its own, which the opposite trade already is. The owner decided against recall.

**Stock that returns to its target over time (D21 options a and b).** A hub would then create and
destroy goods and credits with time, prices would move without any trade, and a hub would be a
renewable source of credits. The owner decided against drift, so that volumes are consistent.

**Price floors and ceilings in the config.** The first hub design bounded the price directly. A
bound on the price leaves the stock unbounded, and so the credits a hub can pay out. The owner
replaced the bounds with `max_stock`, which bounds both.

**Fill a line in part at a stock limit.** A line that crosses `max_stock` or zero could be cut to the
quantity that fits. The trip would then move quantities the player did not confirm, against the
owner's answer 3.

**No Trade Dock (D22 option b).** Every station would have one freighter. A building gives the
station a way to grow its trade (more freighters, a lower commission) and a cost to pay before the
first trade.

**Guests may sell but not buy, or not trade (D13 options b and c).** Both protect against accounts
made to move value, which a hub's curve already makes costly and public. The owner decided that
guests can trade, so that a first sale is possible in the first session.
