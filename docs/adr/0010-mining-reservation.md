# ADR-0010: The mining haul is reserved at launch

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (mining settled on request and the map rule for a depleted asteroid,
  `P5-09`, Consequences); 2026-12-15 (the mining rate fixed at launch, `P5-02`, section 2);
  2026-12-22 (the rig's cargo comes from the level of the docks at launch and is stored on the
  operation as before; no rule changes)
- **Roadmap decision:** D15 (when a mining outcome is fixed), decided by the owner on 2026-12-13 as
  option (a): at launch.
- **Supersedes:** none
- **Superseded by:** section 4, and the rule that a phase end reads no shared row, by ADR-0017

## Context

ADR-0003 (section 6) requires that a station's outcome depend only on its own rows and on values
fixed by an earlier command, so that settling a station gives the same result whenever it runs.
It names D15 as a consequence of that rule and leaves the decision to roadmap item `P5-08`.

### What exists today

Roadmap item `P5-01` moved the mining rules into pure transitions
(`packages/domain/src/mining/transitions.ts`), but kept the outcome where it was decided before:

- **The launch** (`startMiningOperationForPlayer`, `apps/api/src/services/mining.service.ts`)
  reads the asteroid without a lock and only checks that it exists and is not depleted.
- **The arrival** (`station-mining-rig-arrived.handler.ts`) locks the asteroid, turns the rig home
  when another operation is mining it (`destination_occupied`) or when it is depleted
  (`destination_depleted`), and otherwise sets the target to `min(cargo capacity, units left)`.
  The partial unique index `mining_operations_active_asteroid_mining_unique_idx` allows one
  operation in phase `mining` per asteroid.
- **The completion** (`station-mining-completed.handler.ts`) locks the asteroid again and takes
  what is left of the target at that moment.
- **The recall** takes the units mined so far from the asteroid.

What a rig brings home therefore depends on what other stations did between its launch and its
events, and on the order in which the worker handled those events. A late worker changes who gets
what, and mining cannot be settled on request (`P5-09`). The game design document (section 5.1)
already records the owner's decision on D15.

## Decision

### 1. The launch reserves the haul

The launch command, inside the station transaction, locks the asteroid row after the station row
(the lock order of ADR-0003, section 5), and reserves `min(rig cargo, units left)` on it. The
reserved units leave the asteroid at once: `asteroid.remaining_units` drops by the reservation,
and `is_depleted` becomes `true` when nothing is left. The operation stores the reservation as its
`quantity_target`, the units left on the asteroid just after it as
`asteroid_remaining_units_at_launch`, and the one-way flight time as `travel_ms`. The player's scan
of the asteroid takes the units left after the reservation, as it did when the completion took
units before.

A launch at an asteroid with no unit left to reserve is refused with `asteroid_exhausted`
(`409`). A launch at an asteroid that does not exist is still refused with `asteroid_not_found`
(`404`). Two stations that launch at one asteroid at once queue on its row lock: the second
reserves from what the first left, so their shares sum to what the asteroid had.

### 2. Arrival and completion read only the operation

`arriveAtAsteroid` starts the mining phase of the reserved haul, with the mining duration of the
rig. `completeMining` gives the operation its whole haul and sends it home for `travel_ms`. The
return reason is `asteroid_depleted` when the launch reserved the asteroid's last units
(`asteroid_remaining_units_at_launch` is `0`) and `cargo_full` otherwise. Neither transition reads,
locks or writes the asteroid, so their result does not depend on when, or in which order, the
worker handles the events. The return still reads the asteroid's template for its composition,
which never changes. Since roadmap item `P5-02` the launch also fixes the mining rate, the rig's
mining speed times the docks' rate multiplier at their level times the asteroid's yield
multiplier, and stores it as `mining_rate_units_per_min`: the arrival times the mining phase from
it and a recall counts the units mined with it, so neither reads the config or the docks. The
rate changes how long the rig mines its reservation, never the reservation, so the conservation of
section 5 is untouched.

### 3. A recall gives the unmined part back

A recall is a command at the current time. It locks the operation and then the asteroid, as
before. The rig keeps the whole units it has mined (none while flying out), and the rest of its
reservation goes back to the asteroid, which is no longer depleted when it has units again. The
operation's `quantity_target` drops to what it mined, so it holds nothing more to give back: a
rig flying home cannot be recalled again, a retry with the same idempotency key replays the stored
response (`P1-10`), and the event of the phase the recall cut short is dropped by its handler.

### 4. Several rigs may work one asteroid

The one-miner-per-asteroid rule is replaced by "an asteroid accepts rigs until its unreserved units
reach zero". The unique index and the occupied path of the arrival are removed. The arrival outcome
`occupied_destination` and the return reason `destination_occupied` are no longer produced. The
domain keeps `destination_occupied` among the return reasons because a return event queued before
this change may carry it in its payload (since `P5-09`, the operation of such a rig carries it in
`return_reason`), and keeps `destination_depleted` for an operation launched
before this change that reserved nothing.

### 5. Conservation

At every instant, the asteroid's units plus the `quantity_target` of its active operations plus the
units credited by its completed operations equal what the asteroid held before the first launch.
The domain's property test (`transitions.property.test.ts`) checks it over random sessions of
launches, recalls and late, unordered phase ends.

## Consequences

- **Mining can join the station simulation.** Every phase time and the cargo are functions of the
  operation row, which is what `P5-09` needed to make mining a term of `simulateStation`. It did:
  a read or a command applies every phase end that is due, each at its own time, with the worker
  stopped as well as running, and a recall sees the rig in the phase it has at the recall's
  instant.
- **A launch can deplete an asteroid for a whole trip.** A launch that reserves an asteroid's
  last units marks it depleted at once, while its rig is still on the way. `GET /v1/map` therefore
  lists a depleted asteroid as long as an operation that has not completed targets it (`P5-09`),
  so the asteroid, the rig drawn over it and its recall button stay reachable until the rig is
  home. The rule is a display rule only: the asteroid accepts no launch, and the belt top-up
  still counts it as depleted.
- **A rival's launch is what a player competes with,** not its arrival (game design document,
  section 5.1). A rig never arrives to find the asteroid taken.
- **Units leave the asteroid before they are mined.** A rig's reservation is out of reach of other
  players for the whole trip, and a recall returns it. An asteroid that a recall refills after a
  belt top-up replaced it as depleted (roadmap item `P5-04`) simply joins the belt again: the
  belt holds one more non-depleted asteroid until it is mined out.
- **Existing rows.** The migration of `P5-08` brings active operations to the new rule: the rig in
  phase `mining` reserves what its completion would have taken, the rigs flying out reserve in
  launch order up to their cargo, and `travel_ms` is read back from the stored phase times. An
  operation that gets nothing turns home on arrival with `destination_depleted`.
- **Rules every later change must respect:** only the launch and the recall write an asteroid's
  units; a phase-ending transition never reads shared rows; and a new way for units to leave or
  return to an asteroid keeps the conservation of section 5.

## Alternatives considered

- **Keep the outcome at arrival and completion (option (b) of D15).** It keeps the current play,
  where a rig can arrive to find the asteroid taken, but the outcome depends on other stations and
  on the worker's timing, so mining could never be settled on request. Rejected by the owner.
- **Reserve at launch but keep one miner per asteroid.** It would fix the outcome but still turn
  rigs away at arrival for a reason the launch could not see, and it needs a shared read at
  arrival again. Rejected: the reservation already shares the asteroid fairly.
- **Reserve at arrival.** The arrival would still read a shared row whose state depends on when
  other stations were settled. Rejected for the same reason as option (b).
