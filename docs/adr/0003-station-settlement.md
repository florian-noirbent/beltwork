# ADR-0003: Station settlement and locking

- **Status:** Accepted
- **Date:** 2026-12-13
- **Amended:** 2026-12-14 (hub markets; hub stock without reversion; delivery contracts; the
  Aldrin Cycler and connection rows); 2026-12-15 (the mining handlers settle before their own
  work, `P1-07b`; a wake may be due later than the next change, section 3; idempotency keys,
  `P1-10`; D15 closed by ADR-0010, `P5-08`, Consequences; mining joins `simulateStation`,
  `P5-09`, sections 2 and 5 and Consequences; the wake instant as built by `P3-08`, sections 1
  and 3); 2026-12-16 (the belt top-up, a world-scoped event, `P5-04`, section 5; the net worth
  leaderboard reads stations without settling them, `P7-08`, section 3; the constraint entries of
  `P4-07`, section 3); 2026-12-17 (the stored net worth of each station, ADR-0012, sections 3
  and 4); 2026-12-24 (the cleanup of old rows, section 5)
- **Roadmap decision:** D2 (station locking). It also states the rule from which D15 and D19
  follow. D15 itself is closed by roadmap item `P5-08`, and D19 by `P6-01`.
- **Supersedes:** none
- **Superseded by:** none

## Context

ADR-0001 decides that a station is brought to the current time by a pure function before it is
read or changed ("settle on request"), and that event handlers compute with the event's due time.
It leaves three things open, and this record decides them: the exact sequence of a settle, the
mechanism that keeps two transactions from changing one station at the same time (roadmap decision
D2), and the order in which locks are taken.

All paths below are under `apps/api/src`.

### What exists today

**Two lock mechanisms that do not exclude each other.**

- _Lease rows for some event handlers._ The `simulation_locks` table (`db/schema.ts`) has one row
  per locked station: `station_id` (primary key), `locked_by`, `locked_at` and `expires_at`. Each
  handler declares `requiresStationLock` (`services/domain-events/types.ts`). When it is true,
  `processDueDomainEventById` (`services/domain-events.service.ts`) calls
  `acquireStationLeaseLock` before it opens the handler's transaction. The lease is an upsert that
  succeeds only when no row exists or the existing row has expired. It lasts 30 seconds
  (`DEFAULT_STATION_LOCK_LEASE_MS`), is never renewed, and is deleted by `releaseStationLeaseLock`
  in a `finally` block. If the lease is held, the processor returns `lock_contended` and the agent
  (`services/domain-events-agent.service.ts`) retries the event one second later.
- _Only two of the four handlers ask for it._ `requiresStationLock` is `true` for
  `station-building-upgrade-finalize.handler.ts` and `station-mining-rig-returned.handler.ts`, and
  `false` for `station-mining-rig-arrived.handler.ts` and `station-mining-completed.handler.ts`.
- _Row locks for commands._ No command reads `simulation_locks`. `createStationBuildingForPlayer`
  (`services/station.service.ts`), `startMiningOperationForPlayer` and
  `recallMiningOperationForPlayer` (`services/mining.service.ts`) run
  `select id from stations where id = ... for update` inside their transaction. A recall then
  locks the `mining_operations` row, and the `asteroid` row when it takes mined units.
  `upgradeStationBuildingForPlayer` locks only the `station_buildings` row.

The lease therefore keeps two workers from running the upgrade-finalize or rig-returned handler
for one station at the same time, and nothing else. A command and a handler for the same station
can run concurrently. The lease has further weaknesses:

- It is taken and released by separate statements outside the handler's transaction. A process
  that dies between the two leaves the row in place, and the station's lease-taking events wait
  until it expires.
- It expires by wall-clock time. A handler that runs longer than the lease loses its exclusion
  while it is still working.
- Expiry is compared with the `now` passed in by the calling process, not with database time, so
  it depends on the clocks of the workers agreeing.

**No consistent lock order.** Commands lock the station row first. Handlers lock it late, and only
implicitly: every handler that changes something calls `touchStationSimulationTime`
(`services/domain-events/game-domain-event-utils.ts`), an `UPDATE` of the `stations` row, after
its other row locks. The three mining handlers lock the `mining_operations` row first with
`FOR UPDATE`, and the mining-completed handler then locks the `asteroid` row in
`decrementAsteroidRemainingUnits`. So a
recall takes station, then operation, while a mining handler for the same operation takes
operation, then station. The two can deadlock. Postgres then aborts one of them: the request
fails, or the event stays in the table and is picked up again by a later poll.

A handler can meet the station row even before that `UPDATE`. Each insert into `domain_events`,
`player_journal_entries` or `station_inventory` checks the foreign key to `stations`, and for
that check Postgres takes a `FOR KEY SHARE` lock on the station row, which waits for a command's
`FOR UPDATE`. Any insert that references a station is therefore blocked by the commands' lock,
whichever transaction makes it.

The mining launch reads the `asteroid` row without a lock, and the rig-arrived handler reads the
asteroid and checks for another miner (`isAsteroidOccupiedByMiningOperation`) without a lock. The
one-miner rule is finally enforced by the partial unique index
`mining_operations_active_asteroid_mining_unique_idx`.

The processor reads the event row inside the transaction without locking it, so two workers can
run the same event. The handlers tolerate this because each one first checks that the operation or
building is still in the phase named by the payload. Event rows are deleted in both orders: a
handler deletes its own event after it has read it, before or after it touches the station, and a
recall deletes the queued arrival event while it holds the station row.

`domain_events` has a unique index on `idempotency_key`
(`domain_events_idempotency_key_unique_idx`). The column is not null and the index is not partial,
so it covers every row.

**Processing time instead of due time.** `DomainEventHandlerInput` carries `now` and no due time.
The agent passes `new Date()` taken when it drains its queue, and `processDueDomainEventById` does
not read the event's `due_at` at all. Handlers use `now` for everything: the start of the next
phase (`miningPhaseStartedAt = input.now` in the rig-arrived handler, and
`returnPhaseStartedAt = input.now` in `transitionToReturningAndEnqueue`), `completed_at` of the
operation, the journal entry's `occurredAt`, and `stations.last_simulated_at`. An event processed
late therefore shifts every later phase of the chain by the delay, and the journal shows when the
worker ran, not when the thing happened. Commands that need a time call `new Date()` before their
transaction starts, and so before any wait for a lock.

**No settlement.** `getStationSnapshotForPlayer` reads the stored rows and writes nothing.
`stations.last_simulated_at` is written by the handlers and read by no code. Each change has its
own event type and its own handler (four today), and a later feature would add more chains of the
same kind.

**Mining outcomes depend on other stations.** What a rig brings back is decided when its events
are processed, from the shared `asteroid` row: the rig-arrived handler turns the rig around if
another operation is mining there or the asteroid is depleted, and sets the target to
`min(cargo_capacity, remaining_units)`. The mining-completed handler takes what is left at that
moment. The result depends on what other stations did in the meantime and on the order in which
the worker processed their events. It cannot be computed from the station's own rows.

### What is planned

All of this is built: every item named here is merged (roadmap status of 2026-12-16).

Phase 1 of the roadmap builds the simulation kernel: a clock port and effective event time
(`P1-03`), event retries and row claiming (`P1-04`), one station lock (`P1-05`), a station
aggregate and repository (`P1-06`), the pure `simulateStation` and `nextChangeAt` (`P1-07a`) and
the `settleStation` use case with the wake event (`P1-07b`). Production (Phase 3), power, heat and
storage (Phase 4), mining (Phase 5) and hub trading (Phase 6) are then added to the same sequence.
This record must be accepted before `P1-05`.

## Decision

### 1. One settle sequence

Every code path that reads or changes a station runs the same five steps inside one database
transaction:

1. **Lock** the station row.
2. **Load** the station state.
3. **Simulate** in the domain: `simulateStation(state, lastSimulatedAt, effectiveAt)` returns the
   new state and the journal entries to write.
4. **Apply the command**, if there is one, in the domain, to the settled state.
5. **Save** the state and the journal entries, and schedule one wake event at the next change
   that someone outside the station may see (section 3).

"Every code path" means `GET /v1/station`, every station and mining command, and every
station-scoped event handler. A read is a settle with no command. Steps 3 and 4 are pure functions
in `packages/domain`. Steps 1, 2 and 5 are the only ones that touch the database. The
`settleStation` use case (`P1-07b`) is the single implementation, and routes and handlers call it
instead of repeating the steps.

If the command in step 4 is rejected, the transaction is rolled back and the result of step 3 is
discarded with it. Nothing is lost: the next settle computes the same state again from the stored
rows.

### 2. Effective time

Each settle has one instant, `effectiveAt`, that everything in the transaction uses:

- For an HTTP request it is the injected clock's current time, read once.
- For an event handler it is the event's `due_at`, never the time at which the worker runs.

Phase starts, finish times, `last_simulated_at` and the `occurred_at` of journal entries are
derived from `effectiveAt` and from the instants that `simulateStation` computes inside the
interval. A change that became due at 12:00 and is settled at 12:10 is recorded at 12:00. Services
and handlers do not call `new Date()`.

A station never moves back in time. `last_simulated_at` only increases. The instant a settle
works with is `settleAt = max(last_simulated_at, effectiveAt)`: step 3 simulates up to `settleAt`,
step 4 applies the command at `settleAt`, and step 5 stores `settleAt` as the new
`last_simulated_at`. When `effectiveAt` is not later than `last_simulated_at` (for example a late
event for a station that a request has already settled), step 3 therefore changes nothing.

The same held for the mining handlers before their phase changes became part of
`simulateStation` in `P5-09`. From `P1-03` to `P1-07b` they passed the event's `due_at` to
`touchStationSimulationTime`, which wrote `greatest(last_simulated_at, due_at)` instead of the
value it was given. From `P1-07b` to `P5-09` they settled the station at `due_at` with no command
before they changed their mining rows, in the same transaction, and the function is gone. Since
`P5-09` the simulation ends every mining phase at its own instant, so a late event changes nothing
that an earlier settle has not already applied.

### 3. One wake event per station

After each settle, step 5 keeps at most one `station.wake.v1` row in `domain_events` for the
station, due at `nextWakeAt(state)`: the earliest instant at which the state changes without a
command (`nextChangeAt(state)`), or a later one as the end of this section says. If there is no
such instant, the station has no wake row. If the instant moved, the row moves with it.

The row has the fixed idempotency key `station.wake.v1:<stationId>`, and the existing unique index
on `idempotency_key` is what limits a station to one row. No new index is needed. Step 5 either
deletes the row with that key, or writes it with
`INSERT ... ON CONFLICT (idempotency_key) DO UPDATE`. The update sets `due_at` and puts the
processing columns back to their initial values (the attempt and failure
columns that `P1-04` adds), so a wake that was parked after repeated failures is scheduled again
by the next settle. The index covers rows in every state, so a processed or failed row cannot
exist beside a pending one. A partial unique index on `station_id` for pending wake rows would
allow exactly that, and it would need a migration.

The wake handler runs the settle sequence with `effectiveAt` set to the event's `due_at`, as read
when the row is claimed (section 5), and no command. It exists so that time-based outcomes
(journal entries, and later anything another player can observe) happen on time while the owner is
away. It is not needed for correctness: a wake that is late, repeated or out of date settles to
the same state, because settling twice to the same instant changes nothing.

The wake may be due later than the next change of the state, when no one outside the station
sees the changes before it and they write no journal entry. Every read settles first, so such a
change is applied on time for anyone who asks the server, and a wake at a later instant reaches
the same state. A client that shows a snapshot it already holds asks nothing: what it shows goes
stale at the next change of the state, so the instant of the wake cannot serve as the instant at
which it refreshes. A factory job that runs cycle after cycle changes the state at each cycle end, and it must
not cause a wake per cycle (ADR-0006, Consequences). The simulation still stops at each such
change, so the instants at which `simulateStation` stops and the instant of the wake are two
things.

Amended on 2026-12-15, as roadmap item `P3-08` built it: the two are separate functions of the
domain. `nextChangeAt` is the next change of the state, at which the simulation stops and at
which a client refreshes (the station snapshot sends it as `next_change_at`). `nextWakeAt` is the
instant of the wake. Each term of the simulation says whether its changes are quiet, seen by no
one outside the station (`StationTerm.quiet`): the factory terms and the burn are, the upgrade,
mining and trade trip terms are not. The wake is due at the first instant at which a term that is
not quiet changes the state or the simulation writes a journal entry: at a batch that finishes and
at a job that becomes blocked, and not at a cycle end that only adds outputs, at the start of a job
that unblocks, or at the instant a burned resource runs dry. The look-ahead is bounded: when
nothing of those kinds happens before the end of the window after the one that holds the settle
instant (windows of six hours counted from the epoch, `STATION_WAKE_WINDOW_MS`), the wake is due at
the first change at or after that end. Such a wake falls at the start of a window, and the
look-ahead from there ends two windows later, so a station that changes only quietly, and that
nothing else settles, is woken about every twelve hours. The reads of one window find the same
wake, so they do not move the row. The rule
reads the instants of the terms that are not quiet before it simulates ahead, so the quiet changes
must never move them; the upgrade, mining and trade trip instants are fixed when they start.

Amended on 2026-12-16, as roadmap item `P7-08` built it: one reader outside the station does not
settle it, the net worth leaderboard of [ADR-0012](0012-net-worth-leaderboard.md). It reads every
station as its last settle stored it, without a lock, so a station's quiet changes reach the board at
its next settle, which the wake bounds to about twelve hours while the worker runs. The board shows
the state of that earlier instant, never a quiet change before it happened, so the rule above
holds for it.

Amended on 2026-12-17, with the revision of ADR-0012 that the owner approved: the board no longer
reads the stations' rows. Each settle stores the net worth of the state it saves in the station's
row of `station_net_worth`, and the board ranks those rows. What it shows is still the state of the
station's last settle, so nothing of the paragraph above changes.

Amended on 2026-12-16, as roadmap item `P4-07` built it: the constraint conditions write journal
entries, so the rule above makes their instants wake instants without a change of its own. The
instant a burned resource runs dry writes a supply warning, so the wake is due at it, unless the
resource came back less than 30 minutes before, which continues its record without a new warning.
A job that becomes blocked is a wake instant only when it writes an entry, which it no longer does
when it blocks again within 30 minutes of its last wait. The instant a condition record closes, 30 minutes
after the condition last cleared, writes the `info` entry that summarises it, so the wake is due at
it, and `nextChangeAt` reports it too. The term of the conditions is quiet, so a condition that
changes without writing an entry wakes no one.

Amended on 2026-12-22: a station hidden for inactivity has no wake. The first wake whose `due_at`
finds the station hidden (`inactive_stations.hide_after_days` of `gameconfig/map.json`) deletes its row
and settles nothing, so the worker spends nothing on stations whose players left. The rule above
allows it: the wake is not needed for correctness, and the settle after the player's return reaches
the same state and writes the same journal entries. The return schedules the row again, due at once
(section 5). Until then the leaderboard shows the station as its last settle stored it.

A new feature does not add an event type. It adds a rule to `simulateStation` and a term to
`nextChangeAt`.

### 4. D2: the station lock is a row lock on `stations`

The station lock is `SELECT ... FOR NO KEY UPDATE` on the station's row in `stations`, taken as
step 1 inside the transaction that does the work and released by that transaction's commit or
rollback. One helper, `withStationLock(tx, stationId)` (`P1-05`), is the only way to take it.
Commands, reads that settle and event handlers all use it, so two transactions for one station run
strictly one after the other, and transactions for different stations run in parallel.

The mode is `FOR NO KEY UPDATE`, not the `FOR UPDATE` that the commands use today. Both exclude a
second holder of the same lock and any `UPDATE` or `DELETE` of the row. They differ in one point:
`FOR UPDATE` also conflicts with the `FOR KEY SHARE` lock that Postgres takes on the station row
whenever a row that references it is inserted, and `FOR NO KEY UPDATE` does not. With
`FOR UPDATE`, any transaction that inserts a row referencing a station would wait for that
station's lock, whether or not it holds a station lock of its own. A transaction that holds one
station lock and inserts such a row for another station would then wait for a second station, two
such transactions could deadlock, and the rule that a transaction never waits for a second station
would rest on no code ever writing such an insert. No planned feature writes one: a trade is
between one station and an NPC hub (see the consequences). With `FOR NO KEY UPDATE` the rule holds
by construction instead of by review. `FOR NO KEY UPDATE` is also the lock that a plain `UPDATE`
of the station row takes, since no code changes `stations.id`, so the save in step 5 needs nothing
stronger. Deleting a station still takes `FOR UPDATE` and waits for everything.

The lock covers every row the station owns: its `stations` row, `station_buildings`,
`station_inventory`, its `mining_operations`, its `domain_events` and its journal entries. Phase 6
adds the station's trade trips and its player's wallet and transit accounts to this list. `P1-10`
adds its player's idempotency keys (see "Idempotency keys" in section 5). A
transaction inserts, updates or deletes these rows only while it holds the station lock. Because
foreign-key inserts no longer wait for the station lock, the database does not enforce the insert
part of this rule. It is a convention that code review and the concurrency tests of `P1-05` must
keep.

Amended on 2026-12-17 by the revision of ADR-0012: the lock also covers the station's row of
`station_net_worth`, which the settle writes last in step 5. One transaction writes that row
without the station lock: the net worth recount of the world bootstrap (ADR-0012, section 6). It
holds no station lock, takes a key share lock on a batch of station rows, which conflicts with no
station lock, and locks the batch's rows of `station_net_worth` before it reads the stations, so a
settle and the recount never overwrite each other's newer value and cannot deadlock. The deletion
of a player, which deletes both the station and that row by cascade, takes the station row
`FOR UPDATE` right after its station lock (`lockStationRowForDeletion`), so it queues behind the
recount's key share lock before it holds anything the recount waits for.

Amended on 2027-01-01 by [ADR-0022](0022-one-contract-a-week-and-reputation.md): the row also holds the
player's reputation, and the creation of a contract week adds the bonus of the week before to the
rows of several players. It holds no station lock, and locks those rows in ascending station id after
the contract week (`lockStationNetWorthRowsOfPlayers`) and before it writes their contributions. The
settle writes only the net worth columns, so neither overwrites the other.

The `simulation_locks` table, `acquireStationLeaseLock`, `releaseStationLeaseLock`, the
`requiresStationLock` flag and the `lock_contended` result with its one-second retry are removed
(`P1-05`). A transaction that needs a locked station waits for the row instead of failing and
retrying.

### 5. Lock order

Every transaction acquires its locks in this order and never goes back up the list:

1. the station row;
2. `domain_events` rows of that station;
3. mining operation rows (since `P5-09` no code locks one on its own: the operations are part of
   the station aggregate, which the station lock covers);
4. asteroid rows;
5. the row of a trading hub or the row of a contract week (Phase 6);
6. system account rows of the ledger (Phase 6).

Amended on 2027-01-01 by [ADR-0023](0023-help-crates.md): sending a help crate locks two station rows, the
sender's and the receiver's, in ascending `id` and before anything else. It settles only the sender's.
It is the only transaction that locks more than one.

A transaction locks at most one station row. A transaction that holds a station lock locks at most
one row of step 5: one hub or one contract week, never both. One transaction locks two rows of step
5, and it holds no station lock: the creation of a contract week locks the week before it and then
inserts the new one (see "Contract weeks" below). If a transaction locks several rows of one kind,
it takes them in ascending `id`, and contract weeks in the order of their `opens_at`.

The order governs the acquiring of a lock that the transaction does not hold yet. It applies to
every statement that can acquire one: an `UPDATE` or a `DELETE` as much as a `SELECT` with a locking
clause. So no code may take the station lock after it has locked an event, an operation, an
asteroid, a hub, a contract week or a system account, and no code may claim, move or delete an event
row before it holds the station lock.

The order does not restrict when a transaction writes a row that a lock it already holds covers. The
rows covered by the station lock (section 4: the `stations` row, the station's `domain_events` rows
with its wake row, its inventory, operations, trips and its player's accounts) may be written at any
point of the transaction, also after a lock further down the list was acquired. Such a write waits
for nobody, because no other transaction touches these rows without holding the same station lock.
This is what step 5 of the settle relies on: it saves the station row and rewrites the wake row at
the end of the transaction, after a command has locked an operation, an asteroid, a hub or a
contract week. The same holds for the rows that a held hub lock or a held contract week lock covers.

Explicit locks on operation and asteroid rows also use `FOR NO KEY UPDATE`, for the same reason as
the station lock: an insert that references the row (a mining operation or a scan record
references its asteroid) must not wait for it, and must not count as a lock in this order.

**Event rows.** The settle rewrites the station's wake row in step 5, under the station lock, so
the event processor must take the two locks in the same order. Claiming the event row first and
locking the station second would be the reverse order, and a worker and a request for the same
station could deadlock. For a station-scoped event the processor therefore works like this:

1. It reads the event's `id` and `station_id` without a lock. `station_id` never changes.
2. It opens the transaction and takes the station lock with `withStationLock`.
3. It claims the event row:
   `SELECT ... FROM domain_events WHERE id = ? AND station_id = ? FOR UPDATE SKIP LOCKED`.
4. If no row comes back, or the row is no longer pending, or its `due_at` is now later than the
   clock's current time, the event is superseded: it was handled, deleted or moved while the
   processor waited for the station. The processor commits and does nothing.
5. Otherwise it runs the handler with `effectiveAt` set to the `due_at` of the claimed row, and
   deletes or reschedules the row in the same transaction.

Every other write of a station's event row follows the same order, including the retry bookkeeping
of `P1-04` (`attempts`, `last_error`, `next_attempt_at`, `failed_at`), which runs in a new
transaction after the handler's transaction has rolled back and takes the station lock first. Under
the station lock no other transaction can hold the event row, so `SKIP LOCKED` only matters if some
code breaks this rule: the processor then skips the row instead of waiting in the wrong order. An
event with no station (the world-scoped events that `P1-04` makes possible) has no station lock to
take. Its row is claimed directly with `FOR UPDATE SKIP LOCKED`, and its handler must not lock a
station row afterwards. It may lock rows further down the list. The event that opens a contract week
is of this kind: it is world-scoped, claims its own row and then locks contract week rows, and never
a station or a hub. The belt top-up is of this kind too, and takes only an advisory lock (see "Belt
top-up" below).

**Hub and account rows.** The market is a set of NPC trading hubs on the map (roadmap decisions D9,
D10 and D11, decided on 2026-12-14). A trade is between one station and one hub: the command holds
its own station lock, then locks the hub row, also with `FOR NO KEY UPDATE`. The hub lock covers the
hub's stock rows and the hub's ledger account, as the station lock covers the rows of a station. It
covers no contract row. A hub is a shared row like an asteroid, so it is locked only by a command,
after the station, and never by a settle. The accounts of a player (wallet and transit) are
station-owned rows and need no place in the order. The system accounts are the hub accounts, the
contract accounts of the hubs that issue delivery contracts, and the treasury that pays starting
credits. A hub has no settle of its own: its stock changes only when a trade is committed (roadmap
decision D21, no reversion over time), so no read locks a hub to bring it up to date. One thing
locks a hub row without being a command, and it holds no station lock at that time: the world
bootstrap locks a hub when it stores changed parameters, and leaves the stock as it is. No read of a
hub takes a lock.

**Contract weeks and the Aldrin Cycler.** Mars and the Moon open delivery contracts every week
(roadmap decisions D23 and D24, decided on 2026-12-14). The goods are not flown to the hubs. They
are flown to the Aldrin Cycler, one vessel per week that crosses the map on a straight line between
opposite sides (roadmap decisions D26 and D31; the owner decided the cycler on 2026-12-14). Each
week has one row in `contract_weeks`. It holds the week's two instants and the entry and exit point
of the cycler's path, which are drawn from a seed when the row is created and never change
afterwards.

That row is the lock of the week's contracts. `withCyclerLock` takes it with `FOR NO KEY UPDATE`,
and it covers the week's contract rows and their contribution rows, as the hub lock covers a hub's
stock rows. It stands at step 5 of the order, in the place of the hub row. A delivery is a trip of
its own to the cycler, committed under two locks: the station, then the contract week. A trip goes
to one hub or to the cycler and never to both, so no command holds a hub and a contract week
together, and the two need no order between them. A trade at a hub and a delivery therefore never
wait for each other. A delivery for contracts of both issuers posts from two contract accounts and
locks them at step 6, in ascending `id`.

The cycler has no settle, like a hub. Its position at a time `t` is
`A + (B - A) * (t - opens_at) / (closes_at - opens_at)`, computed from the stored path by every
reader. Nothing writes it, so nothing locks a contract week to move the cycler, and a read of the
path takes no lock: the path is immutable. The delivery command computes at commit when its
freighter meets the cycler, from the path, the station's position and the commit time, before it
takes the contract week lock, and stores the result on the trip row.

Two things lock a contract week without being a command, and neither holds a station lock or a hub
lock. The first is the creation of a week. It locks the latest earlier week, inserts the row of the
new week with `ON CONFLICT DO NOTHING` on the unique `opens_at`, and, if it did insert, reads the
latest earlier contract of the template whose turn it is, from which the new one is sized, inserts
this week's contract, and gives the reputation bonus of the earlier week (ADR-0022). It is the one transaction that touches two contract week rows, and it takes them in the
order of their `opens_at`. A delivery holds only one of them, so the two cannot form a cycle. Every
delivery to a week and the creation of its successor take the same lock, so the successor is sized
from a progress that no longer changes: a delivery that gets the lock after the successor exists is
refused. The first week of a world has no earlier row to lock, and the unique index decides between
two creators. The creation is run by the bootstrap, by the world-scoped event described above, and
by a read route when the current week has no row yet. That is the second thing, and the one kind of
read that locks a contract week: the contract routes and the map route read without a lock first,
and only when the week's row is missing do they open a transaction of their own, before any station
lock, and run the creation. So a read waits behind the deliveries of the week before at most a few
times per week, and the transaction is short. No other read of a contract or of the cycler takes a
lock.

**Idempotency keys.** A command sent with an `Idempotency-Key` header (roadmap item `P1-10`) stores
its response in `idempotency_keys`, one row per player and key. The keys of a player are covered by
the lock of the player's station, like the wallet: a command reads its key after it has taken the
station lock and before the settle, and, when the key is unused, inserts it after its command, at
the end of the same transaction. The insert may follow locks further down the list, as any write of
a row that the station lock covers may. So the rows take no place in the order. Two requests with one key queue on the
station lock, and the second reads the key the first committed. The read takes no lock, and the
insert waits for nobody: no other transaction writes a key of the player while the station lock is
held, and the foreign key check on `players` takes a `FOR KEY SHARE` lock, which conflicts only
with the deletion of the player, which runs under the same station lock.

Old keys are deleted by the world-scoped event `world.idempotency_keys.cleanup.v1`. It claims its
own row, holds no station lock and takes none, and deletes the keys older than the retention. A
command never locks or writes such a key: it reads a key without a lock and inserts only a key it
found unused. So the delete waits for no command, and a command that reads a key while the cleanup
deletes it sees it (and replays it) or finds it gone (and runs the command). No transaction waits
for the other, and they cannot form a cycle.

Abandoned guests are deleted by the world-scoped event `world.guests.cleanup.v1` (roadmap item
`P8-06`). Its own transaction claims its row and locks nothing else. It deletes each guest in a
transaction of its own, which takes the guest's station lock first, like the deletion at logout,
and commits before the next one starts. Those transactions are not the event's transaction, so the
rule above (a world-scoped handler takes no station lock) holds. They wait for no lock the event's
transaction holds, because the only row it holds is its own event row, which no other transaction
waits for (another worker skips it), so the two cannot form a cycle. A deletion that committed stays
when the handler fails afterwards; the retry finds the guests that are left.

Old rows are deleted by the world-scoped event `world.old_rows.cleanup.v1`: ended sessions, old journal
entries, and old depleted asteroids with their finished operations. It holds no station lock and takes
none, although a station owns its journal entries and operations: no settle or command writes these
rows again. Only the deletion of a player also deletes them. The cleanup deletes only the rows it can
lock at once (`FOR UPDATE SKIP LOCKED`) and leaves the others for its next run, so it waits for
nobody and cannot be part of a cycle.

**Belt top-up.** The world-scoped event `world.asteroid_belt.top_up.v1` (roadmap item `P5-04`)
claims its own row, holds no station lock and takes none. It then takes the `asteroidBeltTopUp`
advisory lock, which only the top-up and the return of a hidden station (below) take, reads the
stations and the asteroids of the map without a lock, and inserts new asteroid rows. It locks no asteroid row, so it waits for no mining command, and a
mining command never waits for it. A mining launch that takes the last units of an asteroid, and
the creation of a station, insert a new row of that event in their own transaction. The row is
new, so the insert waits for nobody, and it takes no place in the order.

**Connection rows.** The size of a contract depends on how many players were connected on each of
the seven days before its week (roadmap decisions D27 and D32). A connection is an authenticated
request. It updates `players.last_seen_at`, at most once every few minutes, and inserts one row per
player and UTC day into `player_connection_days`. Both belong to the player and not to the station,
because a read that settles nothing is a connection too. They are written by the authentication step
in a statement of its own, which commits before the request's transaction starts. It holds no other
lock while it runs and no lock afterwards, so it has no place in the order and cannot be part of a
cycle. The row lock of that `UPDATE` on `players` is `FOR NO KEY UPDATE`, the mode a plain update
takes, so it does not wait for an insert that references the player. One transaction that holds a
station lock writes these rows, the return of a hidden station (below), and the creation of a week
counts them without locking them.

**Return of a hidden station.** When a player connects again after their station was hidden for
inactivity (`inactive_stations.hide_after_days` of `gameconfig/map.json`), the authentication step
runs one transaction that takes the station lock, then the `asteroidBeltTopUp` advisory lock, moves
the station, schedules its wake row and writes the connection rows. No holder of the advisory lock takes a station lock
afterwards, and a statement that writes the connection rows on its own waits for nothing while it
holds them, so neither can form a cycle with it.

ADR-0008 (`P6-01`) defines the ledger and its accounts within this order, ADR-0009 (`P6-01`) the
hub market, and ADR-0011 (`P6-01`) the delivery contracts and the cycler.

### 6. Settling is station-local

A station's outcome may depend only on its own rows and on values fixed by an earlier command.

Step 3 therefore never reads, locks or writes another station's rows or a shared row such as
`asteroid`, a trading hub or a contract week. Anything a station needs from the shared world is
taken when a command runs, under the locks of section 5, and stored on a row the station owns. From
then on it is a fixed value.

This is what makes the result independent of when and in which order stations are settled, and it
is what allows a settle to hold one station lock and nothing else.

## Consequences

- **One place to add a rule.** Upgrades, production, power, heat and storage become terms of
  `simulateStation` and `nextChangeAt`, and a new term says whether its changes are quiet
  (section 3). `station.wake.v1` replaces
  `station.building.upgrade.finalize.v1` in `P1-07b` and the three mining event types in `P5-09`.
  The handlers of the old types are gone since migration `0032`.
- **The worker is no longer needed for correctness** of anything inside `simulateStation`. With
  the worker stopped, the first request after a change is due applies it at its due time.
- **D15 follows from the station-local rule.** Mining breaks the rule today, as described in the
  context. To settle mining on request, the haul must be fixed by the launch command: the launch
  locks the asteroid (in lock order, after the station), reserves
  `min(rig capacity, unreserved units)` and stores it on the operation. Arrival and completion
  then read only the operation row. This is option (a) of D15. It replaces the
  one-miner-per-asteroid rule and changes the game design document, so it is closed by its own ADR
  in `P5-08`, and mining joins `simulateStation` in `P5-09`. Until `P5-08` the arrival and
  completion handlers read the asteroid when they ran. On 2026-12-15 ADR-0010 closed D15 with
  option (a), and from `P5-08` they read only the operation row. Until `P5-09` the mining
  handlers kept their own events and dated each phase change at the event's `due_at`, even when a
  request had settled the station to a later instant in the meantime, so the simulation saw the
  credited cargo only from the station's current `last_simulated_at` onward, and a recall treated
  an overdue phase as still running. `P5-09` closed that gap: the phase ends are the term
  `miningPhaseEndTerm` of `simulateStation`, the operation carries the reason its rig flies home
  (`return_reason`), the launch and the recall are station commands that read and lock their
  asteroid in a preparation step after the simulation (`prepareCommand`), and the three mining
  event types are replaced by `station.wake.v1`. Their queued rows are handled by a settle at
  their `due_at` and deleted.
- **Trading follows the same rule, and no trade touches a second station.** The market is a set of
  NPC trading hubs (D9, D10), and goods travel by freighter (D11). The price of a trade is fixed by
  the commit command (D19): under the hub lock, in lock order after the station, the command prices
  the trade, moves the hub's stock and stores the result on a trip row that the station owns. The
  hub's stock therefore counts cargo in transit. Arrival and return then read only the trip row and
  the player's own accounts, so they are rules of `simulateStation` like any other. A trade never
  involves another player's station, so nothing is delivered into a station from outside and no
  delivery inbox is needed. ADR-0009 (`P6-01`) records the design. A delivery to a weekly contract
  follows the same rule: the commit raises the contract's shared progress under the contract week
  lock, computes when the freighter meets the Aldrin Cycler, and stores that time and the fixed
  reward on the trip, and the arrival reads only the trip. A settle never computes the cycler's
  position. The close of a contract writes nothing to any station.
- **Reads take a lock and may write.** `GET /v1/station` opens a transaction, locks the station
  row and saves if time has passed. Requests for one station queue behind each other. One player
  owns one station, so contention is low, but the transaction that holds the lock must stay short.
- **Handlers change in two steps.** `P1-05` makes all four handlers take the station row first,
  including the rig-arrived and mining-completed handlers that take no station lock today, so
  their write of the station row no longer comes after the operation and asteroid locks. `P1-03`
  gives them `effectiveAt`.
- **The event processor locks the station before it claims the event.** `P1-04` introduces the
  claim with `FOR UPDATE SKIP LOCKED`. For a station-scoped event the claim comes after the
  station lock, as section 5 describes, and not before it. The existing commands change from
  `FOR UPDATE` to `FOR NO KEY UPDATE` when they move to `withStationLock` in `P1-05`.
- **A crash cannot leave a lock behind.** The lock ends with the transaction, so there is no
  expiry to tune and no dependence on worker clocks.
- **Shared rows become the contention points.** Two stations whose rigs meet at one asteroid each
  hold their own station lock and wait for the asteroid row. Because both took their station first
  and hold only one station, they cannot deadlock. `P1-05` tests this case. Two stations trading at
  one hub meet at the hub row in the same way, and all deliveries of a week meet at that week's row
  (`P6-09`).
- **Rules every later change must respect:**
  - take the station lock through `withStationLock`, first, and never with `FOR UPDATE`;
  - follow the lock order, and extend it in an ADR before adding a new kind of lock;
  - never lock a second station, and never update or delete a row that another station owns;
  - never lock a hub and a contract week in one transaction;
  - claim, move or delete a station's event row only under its station lock;
  - never read shared or foreign rows from `simulateStation`;
  - use `effectiveAt`, never the wall clock;
  - schedule nothing but the single wake event for changes that `simulateStation` covers.
- **Properties that tests must hold** (roadmap section 3.2): settling from `a` to `c` equals
  settling from `a` to `b` and then from `b` to `c`, and settling twice to the same instant
  changes nothing.
- **Follow-up documents.** `docs/database.md` loses `simulation_locks` in `P1-05`.
  `docs/architecture.md` shows the sequence as the target design now and is updated to describe
  it as current behaviour in `P1-07b`.

## Alternatives considered

**Keep and extend the lease rows in `simulation_locks` (D2 option b).** Commands would take the
lease too. A lease survives the transaction, which is its one advantage: it can cover work that
spans several transactions. Nothing here needs that, because a settle is one transaction. In
exchange, the lease needs an expiry, a renewal for slow work, a cleanup after crashes and a retry
loop for contention, and it is not atomic with the state it protects.

**Postgres advisory locks (D2 option c).** `pg_advisory_xact_lock` keyed by station is also released
with the transaction and blocks no row. But the key is a number with no link to the row, so nothing
ties the lock to the data, and a plain `UPDATE` of a station row elsewhere would not conflict with
it. The row lock is taken on the row that is about to be read and written, is visible with the
ordinary row-lock tools, and conflicts with any stray `UPDATE` or `DELETE` of that row. Advisory
locks remain the right tool where there is no row to lock. Nothing planned needs one: a trading hub
has a row of its own, and so has a contract week.

**Optimistic concurrency (a version column, retry on conflict).** No waiting, but every command
and handler needs a retry loop, and a settle that also writes journal entries and the wake row
would redo all of it on conflict. Contention on one station is low and short, so waiting is
cheaper and simpler.

**`SELECT ... FOR UPDATE` as the station lock (what the commands use today).** It is the
strongest row lock and the usual first choice. It also blocks every insert that references the
station, from any transaction, because the foreign-key check takes `FOR KEY SHARE`. That turns an
insert for another station into a wait for that station's lock, which breaks the rule of one
station lock per transaction and allows deadlocks between stations. `FOR NO KEY UPDATE` gives the
same exclusion between settles without that side effect. The price is that the database no longer
stops a stray insert of a child row, so that part of the rule rests on convention.

**Keep the delivery contracts under the lock of the issuing hub.** This was the design before the
Aldrin Cycler, when a delivery was a line of a trade trip to the hub. With one cycler that collects
for both issuers, a freighter can carry goods for a contract of Mars and one of the Moon, and its
commit would lock two hub rows, which the order forbids. Deliveries would also wait behind every
trade at those hubs. A lock per contract row would avoid both, but the creation of a week would then
lock every contract of the week before. One row per week is the smallest thing that a delivery and
the creation of the next week both pass through.

**Claim the event row first, then lock the station.** This is the natural reading of "claim rows
with `SKIP LOCKED`", and it lets a worker skip a busy event without waiting for a station. But the
settle writes the wake row while it holds the station lock, so the two orders form a cycle. The
order chosen here costs a short wait for the station lock before the worker learns that an event
was superseded.

**Serializable isolation instead of explicit locks.** Postgres would detect conflicts without a
lock order, at the cost of retrying any transaction on a serialization failure. It moves the
problem into retry handling everywhere, and makes the cost of a conflict hard to predict.

**One event type per kind of change, as today.** Each feature keeps its own chain of events and
handlers. Every chain needs its own late-processing and supersession logic, the number of queued
rows grows with the number of running things, and nothing happens when the worker is down. One
wake row per station and one pure function replace all of it.

**Settle only on wake events, not on requests.** The request path would stay a plain read, but a
late or stopped worker would again show stale state, which is the gap ADR-0001 sets out to close.

**Let a settle lock shared rows or other stations.** Mining could stay as it is, and a freighter
could be priced against the hub when it arrives. Settling would then need several locks whose set
is known only after loading, outcomes would depend on settle order, and one slow station could
block others. The station-local rule avoids all three, at the price of fixing shared outcomes at
command time: the haul at launch (D15) and the price of a trade at commit (D19).
