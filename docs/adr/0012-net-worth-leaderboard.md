# ADR-0012: Net worth leaderboard

- **Status:** Accepted (by the owner on 2026-12-22)
- **Date:** 2026-12-16
- **Revised:** 2026-12-17 (the owner approved a stored net worth per station in place of the
  computation on read: sections 4 to 6, Consequences and Alternatives considered); 2027-01-01
  ([ADR-0022](0022-one-contract-a-week-and-reputation.md): the board ranks a score, the net worth plus
  the reputation. Where this record says that the board orders by net worth, it orders by score, with
  `rankScores` and the index `station_net_worth_score_idx`)
- **Roadmap decision:** none (roadmap item `P7-08`)
- **Supersedes:** none
- **Superseded by:** none

**Note of 2026-12-17.** The first version of this record computed the board on read: every
`LEADERBOARD_CACHE_SECONDS` (60 seconds) per API process, the next reader waited while four
statements read the ledger accounts, inventory, trip lines and buildings of every station. The
owner judged that this does not scale, and on 2026-12-17 approved the design below, which stores
the net worth of every station, written by the settle, and ranks the stored rows through an index.
The owner accepted the revised record on 2026-12-22. The computation on read is kept under "Alternatives considered" with
the reason it was dropped. Sections 1 to 3 are unchanged.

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
returns the top of the board (at most `NET_WORTH_LEADERBOARD_TOP_SIZE`, 50 rows, by display name,
with a link to the station while the map shows it) and the caller's own row with the parts of their net worth, wherever it stands. A player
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
the trader as they trade; it is not a price that the board reads. The values are those of the config
the process that counts was started with. A resource or a building that the config no longer has is
worth nothing. Every sum saturates at `Number.MAX_SAFE_INTEGER`, which no player reaches in play.

Not counted: the inputs of a factory cycle that is running (they left the inventory when the cycle
started, ADR-0006), the cargo of a mining rig that is not home (a recall can still change it,
ADR-0010) and the part of a unit that a burn has already taken (`consumption_remainder`). Each
reaches the inventory, or leaves it for good, at a later settle.

### 3. Order

A larger net worth ranks higher. Players with the same net worth share a rank, and the next rank
skips as many places ("1, 2, 2, 4"): new players who have done nothing hold the same net worth, and
no order among them would mean anything. Within a shared rank the list is ordered by player id, so
the result does not depend on the order of the read (`rankNetWorths`).

### 4. The settle stores the net worth of its station

Each station has one row in `station_net_worth`: its player, its net worth, the four parts of
section 2, and `updated_at`, the instant of the station state that last changed the row. The row is a row of
the station, like its inventory: the station lock covers it (ADR-0003, section 4).

- **Every settle writes it.** Step 5 of the settle sequence (ADR-0003, section 1) ends with
  `recordStationNetWorth`: it counts the net worth of the state it has just saved
  (`stationNetWorthHoldings` of the domain reads the balances, inventory, trips and buildings of the
  aggregate, then `netWorthCalculator`) and upserts the row, in the same transaction and under the
  same lock. It reads no row: the aggregate holds everything the net worth counts. A row
  whose values stay the same is not written; otherwise `updated_at` is the settle instant.
- **So does every command.** Every command that changes what a station holds (build, upgrade,
  cancel, production start and stop, mining launch and recall, trade and delivery commits, a scan)
  runs inside a settle, so it is counted by the same write; no command writes the row on its own.
  A command's writes after the settle (the hub stocks and history of a trade, the asteroid of a
  mining launch, the contract progress of a delivery) are rows of a hub, an asteroid or a contract,
  never holdings of a station. The ledger postings of a trade or a delivery move credits between
  the station's own accounts and system accounts (hub, contract, treasury) only, so no command
  changes the holdings of another player's station, and no station's row is written outside its
  own lock by play.
- **The creation of a station writes its first row**, from the station as created, in the
  creation's transaction.
- **A deleted player** loses the row with their station (`ON DELETE CASCADE`).

The board reads the rows and takes no lock. What a row leaves out is the quiet changes of
ADR-0003, section 3 since the station's last settle: the factory output and the burned resources.
The upgrade, mining and trade trip terms are not quiet, so the wake applies them on time, and none
of them changes a net worth anyway except a rig that comes home. A station's factory output
therefore reaches the board at its next settle: when its owner reads or commands, or at its wake,
which comes at least about every twelve hours while the worker runs. A station whose owner stays
away while the worker is stopped stays at its last settle until the worker runs again.

This amends the reading of ADR-0003, section 3. The board is a reader outside the station, but it
does not see a change before the wake: it sees the state of an earlier instant, the last settle,
and says so. The rule of section 3 stays as it is: a quiet change must still never be shown as
applied before it happened, and the board never shows one.

### 5. The board reads the stored rows on every request, without a cache

`GET /v1/leaderboard` runs three statements in one read-only `REPEATABLE READ` transaction, and a fourth
for the row of a station that the request names, so all come from one snapshot:

- the top `NET_WORTH_LEADERBOARD_TOP_SIZE` rows in board order, through the index
  `station_net_worth_board_idx` on `(net_worth DESC, player_id)`, joined to `players` for the
  display name. The application ranks them with `rankNetWorths`: the top is a prefix of the board,
  so a rank within it is the rank on the whole board;
- the caller's row, through the unique index on `player_id`, with its rank: one more than the
  number of rows whose net worth is larger, so players who tie share it;
- the number of rows, `player_count`.

Postgres orders `uuid` values by their bytes, which is the code unit order of their lowercase text,
so the order within a tie is the order of `rankNetWorths`. `computed_at` is the clock time of the
read. A player whose station has no row yet (a station the previous release created during a
rollout, until its next settle or the next bootstrap) is not on the board and gets `own: null`.

The 60 second cache of each API process and its setting `LEADERBOARD_CACHE_SECONDS` are removed.
The top is an index scan of 50 rows; on 100 000 rows it took a quarter of a millisecond. The two
counts read the narrow table: on 100 000 rows the caller's rank and the player count each took
about 10 ms at worst. That is cheap enough for a page that is loaded on demand and never polled. A
cache would also serve a board up to a minute older than the rows, and it could not hold the
caller's row, which is per request: a cached top beside a fresh own row could show a player twice
with two values. If the counts ever matter, `player_count` can be kept for a short time on its own,
since it does not depend on the caller.

### 6. The world bootstrap counts every row again

The values of section 2 come from the config, and a release may change `base_value_credits` or a
building cost, which changes the net worth of every station without a settle. A station that the
previous release created or changed during a rollout (ADR-0004 and `docs/deployment.md`: the old
`api` and `worker` keep running on the migrated schema) has no row or an old one. So the world
bootstrap, which runs on every release after the migrations, ends with a recount
(`recountStationNetWorths`):

- It works in batches of stations in ascending id (500 per transaction), and settles nothing: each
  station counts as its stored rows are, as a settle would count it at its `last_simulated_at`,
  which becomes the `updated_at` of a row that changes. It reads the rows of a batch in four statements, whatever
  its size.
- In each batch it first takes the stations with a key share lock, which conflicts with no station
  lock and keeps them from being deleted while it creates their missing rows (zeros, replaced in the
  same transaction), then locks the batch's rows of `station_net_worth`, then reads the holdings and
  writes the new values.
- It takes no station lock. It locks the stored rows instead, in a `READ COMMITTED` transaction,
  and reads the station rows only once it holds them. A settle writes its row last in its
  transaction. If a settle wrote a row first, the recount waits for that settle to commit and then
  reads what it saved. If the recount holds a row first, the settle waits to write the value of its
  own state over the recount's when the batch commits. Either way the row ends with the value of the
  last committed state of the station. After it writes its row, the transaction of a settle takes no
  explicit lock and writes only rows that the locks it already holds cover (the hub stocks of a
  trade, the asteroid of a mining launch, the contract progress of a delivery), so a recount that
  waits for a row waits for a transaction that waits for nothing; the two cannot deadlock. This is
  the one writer of a station's row that does not hold the station lock.
- The deletion of a player (`deletePlayerUnderStationLock`: a guest who logs out, the cleanup of
  abandoned guests) is the one transaction that conflicts with both locks of the recount: the
  cascade deletes the station, which waits for the key share lock, and the station's row of
  `station_net_worth`. PostgreSQL runs the cascades from `players` in the order of their trigger
  names, which end with an object id, so which comes first depends on the database; with the stored
  row first, the deletion would hold it while it waits for the station, and the recount would hold
  the station while it waits for the row. So the deletion takes the station row `FOR UPDATE`
  (`lockStationRowForDeletion`) right after its station lock and before it deletes anything: it
  waits for a batch while it holds only the station lock, which the recount never waits for, and a
  batch that comes later waits for the deletion and skips the station. The previous release does
  not take that lock, so during the rollout of this release alone a guest deleted while the
  bootstrap runs can still meet the deadlock; PostgreSQL then ends one of the two, and a deletion
  or a bootstrap that failed that way is safe to run again.
- Running it twice with the same config changes nothing. The migration that adds the table
  (`0027_station_net_worth`) creates no row: the value needs the config, which only the
  application has, and the bootstrap that runs after it counts every station, so the board is
  complete after the deploy.

## Consequences

- A read of the board costs three statements on one narrow table, and nothing proportional to what
  the players hold. Each settle costs one upsert more, and the count of the net worth of a state
  already in memory.
- The board can be behind a station by its factory output since its last settle, up to about
  twelve hours while the worker runs. The web page says that a station counts as it stood at its
  last update. Every command shows on the board at once.
- A change of `base_value_credits` or of a building cost changes every net worth at the world
  bootstrap of the release that brings it, which runs before that release serves
  (`docs/deployment.md`). It moves no credits. A rollback runs the bootstrap of the previous
  release, which counts every row again at its own config; a rollback to a release older than this
  revision leaves the table unread and unwritten, and the next release counts it again.
- During a rollout the previous release settles stations without writing their rows. Those rows
  stay at their last value until the station's next settle by the new release, or the next
  bootstrap. Such a settle does not wait for the recount either, so a batch that reads a station
  while the previous release settles it can count rows of before and of after that settle; the
  same next settle or bootstrap corrects it.
- `station_net_worth` is a projection: it can always be counted again from the rows of the
  stations, and the invariant tests (`netWorthViolations` of `test/invariants.ts`) check that every
  row equals that count after a run of commands.
- The perks of the contract leaderboard (ADR-0011, section 9) are unrelated: a net worth rank gives
  nothing, in the MVP and after it, until a decision says otherwise.

## Alternatives considered

- **Compute the board on read, with a cache.** The first version of this record. A read model
  loaded what every player holds, as stored, in four statements (players with their accounts,
  inventory, purchase lines of trips that are not completed, buildings) in one `REPEATABLE READ`
  snapshot, counted and ranked everything in memory, and kept the board for
  `LEADERBOARD_CACHE_SECONDS` per API process. It needed no new table and no write in the settle.
  It was dropped because its cost grows with everything all players hold, not with the page: every
  minute, in every API process, the next reader waited while it scanned every station's rows (a
  quarter of a second on 20 000 stations with a million trip lines, and trips are never deleted),
  and its cache made the board up to a minute older than the rows. The owner chose the stored rows
  on 2026-12-17. Its four statements live on as the recount of section 6, which runs them per batch
  once per release instead of over the whole world every minute.
- **Recount in the bootstrap under the station lock, one station per transaction.** It would
  follow ADR-0003, section 4 without an exception, but it takes one transaction and a full load of
  the aggregate per station on every release, and it blocks each player's commands while it does.
  Locking the stored rows instead (section 6) is as safe and works in batches.
- **Write the row with database triggers on the holdings tables.** It would keep the row current
  for any writer, including the previous release during a rollout, but the net worth needs the
  config's base values and cost curves, which the database does not have, and the count would run
  once per changed row instead of once per settle.
- **Settle every station before the read.** Exact, but it takes a lock per player and writes every
  station on a public read, and it serialises with every command of every player.
- **Simulate every station in memory, without a lock or a write.** Exact as well, and it keeps
  ADR-0003, section 3 literally true. It loads the whole aggregate of every station (factory jobs,
  mining operations, trips) and runs the simulation up to twelve hours for each. The gain, factory
  output that shows a few hours earlier on a board that ranks long-run wealth, does not pay for that
  cost.
- **Count at hub prices.** A player could raise their own rank by trading at a thin hub, and the
  value of a good would depend on which hub is asked. Base values are fixed by the config.
- **Rank ties by player id or by age.** Either would put an arbitrary order on many new players with
  the same net worth. A shared rank states the tie.
- **Count the cost of buildings at zero.** Building is the main use of resources (GDD section 4),
  so a player who invests would fall on the board for doing what the game asks.
