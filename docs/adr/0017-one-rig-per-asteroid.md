# ADR-0017: One rig mines an asteroid at a time

- **Status:** Accepted
- **Date:** 2026-12-29
- **Roadmap decision:** changes the outcome of D15, decided by the owner on 2026-12-29
- **Supersedes:** section 4 of ADR-0010, and its rule that a phase end reads no shared row
- **Superseded by:** none

## Context

ADR-0010 fixes a haul at launch and lets several rigs work one asteroid. The owner decided that an
asteroid takes one rig at a time, for all players: a station cannot send two of its rigs to one
asteroid, and a rig that arrives while another player's rig mines comes home.

ADR-0010 had removed such a rule because the outcome then depended on when each station was settled:
the arrival looked at the state of the other rig's row. The new rule must not bring that back.

## Decision

### 1. A station has one rig at an asteroid

A launch at an asteroid that a rig of the station flies to or mines is refused with
`409 asteroid_has_rig`. A rig that flies home has left the asteroid.

A VIP whose rigs are all out may queue a trip to an asteroid that their own rig is still on, but only
one trip for each asteroid. A waiting trip whose asteroid still has a rig of the station goes on
waiting and lets the next one pass.

### 2. The first rig to arrive mines, and another one turns back

A rig occupies its asteroid from its arrival until it leaves, not while it flies there. A rig that
arrives meanwhile gives its whole reservation back, flies home empty with the return reason
`destination_occupied`, and the journal says why (outcome `occupied_destination`). At the same instant
the rig launched first mines, then the one with the lower id. A rig that arrives as the other leaves
mines.

The launch still reserves the haul (ADR-0010, section 1). A launch at an asteroid that is occupied now
is allowed, since the other rig may be gone at the arrival.

### 3. The outcome follows from the operations, not from the order of the settles

The settle of an arrival locks the asteroid and reads the operations of every station there
(`LockedAsteroid.visits`). `findsAsteroidOccupied` (`packages/domain/src/mining/occupancy.ts`) replays
their arrivals in time order: a rig whose station is not settled yet counts from the arrival its launch
fixed, unless it turns back itself. So two stations reach the same outcome whichever is settled first.

### 4. The map says when an asteroid is occupied

`GET /v1/map` gives each asteroid `occupied_until`: when the rig that mines there leaves, or `null`.
The asteroid panel shows it, and warns when a rig sent now would turn back. Rigs on their way are not
part of it. The bot players use the same field and choose another asteroid.

## Consequences

- An arrival takes an asteroid lock, after the station lock, in the order of ADR-0003.
- The units of an asteroid are written by a launch, a recall and an arrival that turns back. The
  conservation of ADR-0010, section 5, holds.
- A rival can cost a player a flight. A new station has five asteroids in scan range, and one rig for
  its first hours.
- **Known gap:** a trip that waits in the queue of a VIP is not an operation until its station is
  settled. When the worker is late, a rig that arrives after it may mine first. The stay that is stored
  first then stands, so two rigs still never mine at once.

## Alternatives considered

- **Refuse a launch while the asteroid is occupied.** The other rig is often gone at the arrival, and
  the owner asked for the rig to come home.
- **Reserve the asteroid from the launch.** A far station would keep everyone away for its whole
  flight.
- **Store the occupant on the asteroid row.** It is only right when the stations are settled in the
  order of their arrivals.
