# ADR-0001: Tick-less, event-driven simulation with catch-up

- **Status:** Accepted
- **Date:** 2026-12-13
- **Roadmap decision:** D1 (simulation model)
- **Supersedes:** none
- **Superseded by:** none

## Context

Beltwork is an idle automation game. Players leave for hours, and their station must have made
the same progress when they return as if they had watched it. The game needs a rule for when the
server computes that progress.

`AGENT.md` sets the constraints, under "Architecture Constraints" and "Engineering Rules":

- the backend executes logic only on HTTP requests and on explicit domain events;
- resource and production state is derived by catch-up from timestamps;
- the server never relies on per-second loops or an in-memory ticking simulation;
- domain logic is deterministic and server-authoritative, timestamps are UTC server time, and
  catch-up logic is safe to run repeatedly.

### What exists today

_Note added on 2026-12-15 (`P1-08`): this section describes the code on the date of this ADR. The
code has changed since. In particular, ADR-0003 replaced the lease lock, and the agent now runs
in a separate worker process, or in the API process when `RUN_WORKER_IN_PROCESS` is on.
[architecture.md](../architecture.md) describes the current code._

The code implements the event-driven half of this model. Catch-up on request does not exist yet.

**Deferred events.** The `domain_events` table (`apps/api/src/db/schema.ts`) stores one row per
future change: `station_id`, `event_type`, `payload_json`, a unique `idempotency_key` and
`due_at`. Commands insert the row in the same transaction as the state change that schedules it.
Four event types are registered in
`apps/api/src/services/domain-events/game-domain-event-registry.ts`:

| Event type                             | Inserted by                                       | Handler effect                                                                                 |
| -------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `station.building.upgrade.finalize.v1` | Building upgrade (`station.service.ts`)           | Raises the building level by one and writes a journal entry.                                   |
| `station.mining.rig.arrived.v1`        | Mining launch (`mining.service.ts`)               | Starts the mining phase, or sends the rig back if the asteroid is taken or depleted.           |
| `station.mining.completed.v1`          | Rig-arrived handler                               | Takes the cargo from the asteroid and starts the return trip.                                  |
| `station.mining.rig.returned.v1`       | Rig-arrived and mining-completed handlers, recall | Credits the cargo to station inventory and writes a journal entry when cargo was brought back. |

A handler deletes its event row when it finishes, and inserts the next event of the chain if
there is one. Each payload carries the phase start time (`phase_started_at` or
`upgrade_started_at`). A handler whose payload no longer matches the row, for example after a
recall, deletes the event and does nothing else. Repeating or superseding an event is therefore
harmless.

**The agent.** `startDomainEventsAgent` (`apps/api/src/services/domain-events-agent.service.ts`)
runs inside the API process, started from `apps/api/src/index.ts`. Every 10 seconds it reads up to
200 unprocessed events due within the next 10 seconds, keeps them in an in-memory queue, and sets
one timer for the earliest due time. When the timer fires it processes each due event through
`processDueDomainEventById` (`apps/api/src/services/domain-events.service.ts`), which runs the
handler in a database transaction. This is a scheduler for known future events, not a game tick:
it changes no state when no event is due, and the state it writes is decided by the handler, not
by how often the agent runs.

**Locking.** The upgrade-finalize and rig-returned handlers set `requiresStationLock`, and the
processor takes a 30-second lease row in `simulation_locks` before it runs them. If the lease is
held, the agent retries the event one second later. Inside the transaction, the mining handlers lock
the `mining_operations` row with `SELECT ... FOR UPDATE`, and the asteroid row when they change it.
The rig-arrived and mining-completed handlers take no station-level lock. Commands use row locks
instead: building creation and mining launch and recall lock the `stations` row, and an upgrade
locks the `station_buildings` row. The two mechanisms do not exclude each other. This is design
decision D2, and it is settled by ADR-0003 (roadmap item `P1-01`).

**Reads.** `GET /v1/station` reads the stored rows and settles nothing. It derives
`upgrade_finish_at` from `upgrade_started_at` plus the fixed 60-second upgrade duration. The web
client (`apps/web/src/hooks/useStationState.ts`) sets a timer for the earliest upgrade or mining
phase finish time, refetches the station and map snapshots when it fires, and keeps retrying while
the snapshot still shows the finished phase. The mining progress bar is interpolated on the client
from the phase timestamps. `stations.last_simulated_at` is written by the handlers but not read by
any code.

**Known gaps.** These were the parts of the model that were not built when this record was
written. Phase 1 of the roadmap closed all of them (Decision, last paragraph), and roadmap item
`P0-12` removed the factory scaffolding:

- There is no catch-up on request. Progress is applied only when the agent processes an event. If
  the agent is not running, upgrades and mining stop advancing. `processDueDomainEventsOnce` is
  called only from tests.
- Handlers use the processing time (`now`) instead of the event's `due_at`, for example
  `miningPhaseStartedAt = input.now` in `station-mining-rig-arrived.handler.ts`. A late agent
  shifts the rest of the chain later.
- A handler that throws leaves its event in place, and the event is retried on every later poll
  with no limit. The processor (`apps/api/src/services/domain-events.service.ts`) deletes, without
  running anything, an event with no `station_id`, an event type that has no handler, and a
  payload its handler cannot parse.
- The in-memory factory job scaffolding (`apps/api/src/factory-jobs/service.ts`) takes
  `elapsed_seconds` from the client, which breaks the server-authoritative rule. It is not part of
  this model and is removed by roadmap item `P0-12`.

## Decision

Beltwork keeps the tick-less, event-driven model and completes it. There is no global or
per-station game tick.

1. **State changes at known instants.** Server state changes only inside an HTTP command or a
   deferred domain event. Between those instants the state is a function of the stored rows and
   the time, computed from timestamps.
2. **Events carry their effective time.** A handler computes with the event's `due_at`, not with
   the time it happens to run. Processing an event late produces the same state as processing it
   on time.
3. **Settle on request.** Before a station is read or changed, it is brought to the current time
   by a pure function, `simulateStation(state, from, to)`, so the result does not depend on whether
   the worker ran. Each station then keeps at most one wake event, due at the next instant its
   state changes by itself (`nextChangeAt(state)`), so that time-based outcomes such as journal
   entries still happen while the player is away.
4. **Catch-up is deterministic and idempotent.** Settling twice to the same instant changes
   nothing, and settling from `a` to `c` equals settling from `a` to `b` and then from `b` to `c`.
   Simulation code reads time from an injected clock, never from `Date.now()`.

The existing event table, agent and handlers are the starting point, not something to replace.
Points 2 to 4 are planned work. The roadmap builds them in Phase 1: effective event time and the
clock port (`P1-03`), the pure domain package (`P1-02`), event retries and dead-letter state
(`P1-04`), and `simulateStation`, `nextChangeAt` and the `station.wake.v1` event (`P1-07a`,
`P1-07b`). ADR-0003 records the settlement sequence and the lock order.

## Consequences

- The cost of the simulation grows with player activity and with scheduled events, not with the
  number of stations times elapsed time. An idle station costs nothing until it is read or its
  next event is due.
- Every rule must be expressible in closed form over an interval: "what is the state at time T,
  given the state at time S". Rules that need step-by-step accumulation (for example heat that
  builds up over time) must be split at the instants where their rate changes, and each such
  instant becomes a term of `nextChangeAt`. The roadmap's power and heat default (D6, steady-state
  throttle) follows from this.
- Outcomes must not depend on the order in which stations are settled. A station's result may
  depend only on its own rows and on values fixed by an earlier command. ADR-0003 states this rule,
  and decision D15 (fixing a mining haul at launch) follows from it.
- The background worker remains necessary for time-based side effects that no request triggers,
  but correctness no longer depends on it once settle-on-request exists. Since `P1-07b` and, for
  mining, `P5-09`, it no longer does.
- Tests can drive time directly with an injected clock and property tests (split invariance,
  idempotence) instead of sleeping on real time.
- The client keeps refreshing at known due times, which matches `AGENT.md` (no push updates).
  Push transport is a separate decision (D12), recorded since in ADR-0014: the API pushes change
  notices only, and the client still reads the state at known due times.

## Alternatives considered

**A scheduled global tick.** A job advances every station by a fixed step (for example every
second or minute). It is simple to reason about one step at a time, but the work grows with the
number of stations whether or not anyone plays, offline progress is limited by how far behind the
tick falls, a stopped job stops the whole world, and the result depends on the tick length. It
contradicts the `AGENT.md` constraint against per-second loops, and it would discard the working
event chain for mining and upgrades.

**Catch-up on request only, with no deferred events.** Every change is computed when the player
next makes a request. This is the cheapest option, but nothing happens while nobody asks: the
journal would show no entry at the time a rig returned, and changes that involve shared state (the
asteroid a rig mines) would wait for the owner's next visit. The wake event keeps this cost low
(one row per station) while keeping time-based outcomes on time.

**Events only, as today.** Keep applying all progress in event handlers and never settle on
request. Correctness then depends on the worker being up and on time, and every new feature
(production, power, storage) needs its own event chain. Settle-on-request turns each later feature
into a rule added to one function.
