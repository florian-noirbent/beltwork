# ADR-0012: Net worth leaderboard

- **Status:** Proposed
- **Date:** 2026-12-16
- **Roadmap decision:** none (roadmap item `P7-08`)
- **Supersedes:** none
- **Superseded by:** none

## Context

Roadmap item `P7-08` adds one leaderboard of all players, ranked by net worth, as the indirect
competition of GDD section 8.2. It is a different board from the participation leaderboard of each
delivery contract ([ADR-0011](0011-delivery-contracts.md), section 9), which ranks the contributors
of one contract by units delivered and belongs to the contract routes (`P6-18`) and the contracts
page (`P7-10`). Nothing of this record changes that board.

What a player holds is spread over several rows that the station owns: the `wallet` and `transit`
accounts of the ledger ([ADR-0008](0008-currency-and-ledger.md)), `station_inventory`,
`station_buildings`, and the `trade_trips` with their `trade_trip_lines`
([ADR-0009](0009-hub-markets.md)). These rows are written by the settle sequence of
[ADR-0003](0003-station-settlement.md), and by the commands that run inside it.

Two facts make a board of all players different from every other read of the API:

- It reads every station, not one. Every other read of a station settles it first, under its lock
  (ADR-0003, section 1). Settling every station for one read would take one lock per player and
  write every station, on a route that any player may call.
- Since `P3-08`, a station that only produces may be settled about every twelve hours (ADR-0003,
  section 3): the wake may be due later than the next change of the state "when no one outside the
  station sees the changes before it". A public board is someone outside the station. The review of
  `P3-08` left open what a reader that does not settle stations shows.

## Decision

### 1. One board of all players

`GET /v1/leaderboard` ranks every player who has a station by net worth. It needs a session and
returns the top of the board (at most `NET_WORTH_LEADERBOARD_TOP_SIZE`, 50 rows, by display name
only) and the caller's own row with the parts of their net worth, wherever it stands. A player
without a station has no holdings and is not on the board. A rank gives nothing.

### 2. What a net worth counts

The domain function `netWorthCalculator` (`packages/domain/src/net-worth/net-worth.ts`) adds four
parts, each a whole number of credits:

- **Credits:** the balance of the wallet and of the transit account. A sale or a delivery whose
  freighter has not arrived counts at the price its commit fixed, and the release at the arrival
  does not change the sum. A player created before the ledger has no accounts and counts zero.
- **Inventory:** every unit in `station_inventory`, at the `base_value_credits` of its resource.
- **Goods on freighters:** every unit of a `purchase` line of a trip that is not `completed`, at the
  same value. A completed trip has put its goods in the inventory; a trip whose `return_at` has
  passed but whose station has not been settled is still `returning`, and its goods are counted on
  the freighter. Either way each unit counts once.
- **Buildings:** for every building, the construction cost of every level from 1 to the level it
  has paid (`paidBuildingLevel`: the built level when idle, the level it is constructing or
  upgrading to otherwise, since the cost leaves the inventory when the work starts and a cancel
  gives all of it back). Each resource of a cost counts at its `base_value_credits`. Buildings the
  starter station received without a cost count the same way, so every station is measured alike.

Hub prices are never used, so no trade can move a rank by moving a price, and the value of a good
does not depend on the hub a player would sell it to. A trade still changes the trader's own net
worth by the difference between the price it fixed and the base values: a purchase below them (for
example water at Tranquility Relay, whose ask at target stock is about 84 credits against a base
value of 100) or a sale above them raises it, and the reverse lowers it. That is the trader's own
gain or loss at the base values, bounded by the hub's stock and by the price, which moves against
the trader as they trade; it is not a price that the board reads. The values are those of the config the API
was started with. A resource or a building that the config no longer has is worth nothing. Every
sum saturates at `Number.MAX_SAFE_INTEGER`, which no player reaches in play.

Not counted: the inputs of a factory cycle that is running (they left the inventory when the cycle
started, ADR-0006), the cargo of a mining rig that is not home (a recall can still change it,
ADR-0010) and the part of a unit that a burn has already taken (`consumption_remainder`). Each
reaches the inventory, or leaves it for good, at a later settle.

### 3. Order

A larger net worth ranks higher. Players with the same net worth share a rank, and the next rank
skips as many places ("1, 2, 2, 4"): new players who have done nothing hold the same net worth, and
no order among them would mean anything. Within a shared rank the list is ordered by player id, so
the result does not depend on the order of the read (`rankNetWorths`).

### 4. The board reads stations as stored and settles none

The board reads the rows of every station as the last settlement of that station saved them. It
takes no lock and writes nothing. Its read model (`infra/net-worth-holdings.ts`) reads all four
kinds of rows in four statements, whatever the number of players, in one read-only `REPEATABLE
READ` transaction, so all of them come from one snapshot and a trip that completes during the read
is counted once.

What the stored rows leave out is the quiet changes of ADR-0003, section 3 since the last settle:
the factory output and the burned resources. The upgrade, mining and trade trip terms are not
quiet, so the wake applies them on time, and none of them changes a net worth anyway except a rig
that comes home. A station's factory output therefore reaches the board at its next settle: when
its owner reads or commands, or at its wake, which comes at least about every twelve hours while
the worker runs. A station whose owner stays away while the worker is stopped stays at its last
settle until the worker runs again.

This amends the reading of ADR-0003, section 3. The board is a reader outside the station, but it
does not see a change before the wake: it sees the state of an earlier instant, the last settle,
and says so. The rule of section 3 stays as it is: a quiet change must still never be shown as
applied before it happened, and the board never shows one.

### 5. Cache

Each API process keeps one board for `LEADERBOARD_CACHE_SECONDS` (default 60), counted by the
injected clock from the start of its computation (`createExpiringValue`). Every caller in that time
reads the same board and the same `computed_at`; only the choice of the caller's row is made per
request. Callers that arrive while the board is computed wait for that computation, so there is at
most one at a time per process, and a computation that fails is not kept. A player who joined after
`computed_at` gets `own: null` until the next computation. Two API processes may serve boards
computed at different instants.

## Consequences

- The board costs four statements and a pass in memory over every station per cache period and
  process, and nothing per request beyond the choice of the caller's row. It scales with the number
  of players, which is fine at the size of the MVP: on 20 000 stations with a million trip lines the
  four statements took about a quarter of a second. Trips are never deleted, so the statement of
  goods on freighters may scan every trip line when the planner prefers a hash join; with few
  active trips it finds them through the partial index and the primary key of `trade_trip_lines`. A board that must serve many thousands of players
  can keep the net worth in a table instead, written by the settle.
- The board can be behind a station by up to about twelve hours of factory output, plus the cache
  time. The web page says that a station counts as it stood at its last update.
- A change of `base_value_credits` or of a building cost in the config changes every net worth at
  the next start of the API. It moves no credits.
- The perks of the contract leaderboard (ADR-0011, section 9) are unrelated: a net worth rank gives
  nothing, in the MVP and after it, until a decision says otherwise.

## Alternatives considered

- **Settle every station before the read.** Exact, but it takes a lock per player and writes every
  station on a public read, and it serialises with every command of every player.
- **Simulate every station in memory, without a lock or a write.** Exact as well, and it keeps
  ADR-0003, section 3 literally true. It loads the whole aggregate of every station (factory jobs,
  mining operations, trips) and runs the simulation up to twelve hours for each, per cache period.
  The gain, factory output that shows a few hours earlier on a board that ranks long-run wealth,
  does not pay for that cost. It can be added behind the same port if play shows that it matters.
- **Count at hub prices.** A player could raise their own rank by trading at a thin hub, and the
  value of a good would depend on which hub is asked. Base values are fixed by the config.
- **Rank ties by player id or by age.** Either would put an arbitrary order on many new players with
  the same net worth. A shared rank states the tie.
- **Count the cost of buildings at zero.** Building is the main use of resources (GDD section 4),
  so a player who invests would fall on the board for doing what the game asks.
