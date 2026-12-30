# ADR-0020: A station drifts along a course that it can always finish later

- **Status:** Accepted
- **Date:** 2026-12-30
- **Roadmap decision:** none
- **Supersedes:** none
- **Superseded by:** none

## Context

A station stood where it was created. The owner wants players to steer it slowly: to meet the Aldrin
Cycler, to stay close to a market or to find free space for mining. It must not come back on the
other side of the map at an edge, and the stations of absent players must not pile up in a corner.
Moving burns water, makes heat and needs a building of its own.

The simulation has no ticks (ADR-0001), so nothing may move a station step by step. ADR-0007 burns
resources at whole rates, so that the result does not depend on where a settle stops.

## Decision

### 1. A course has an end, and the position is calculated

A course is an end point, a speed and a start. `stationPositionAt` (`packages/domain`) gives the
position at any instant, on the server and in a client. `stations.x` and `y` change only when a course
starts, stops or ends. The course keeps the speed that it was set with: an upgrade counts from the
next course on.

The player sets a course with `PUT /v1/station/course`, a place on the map. It costs nothing, starts at
once, and may change at any time. A place at the station itself stops it.

### 2. A course ends where the station may park

The end keeps the border distance of new stations (1,000 units), the hub distance (500 units) and the
overlap distance (120 units) from the parking spot of every other active station. A station without a
course is parked where it stands. One that waits for water keeps the place where it waits as well,
since that may take weeks. The end lies at most 7 days of drifting away
(`max_course_days`).

A place that breaks a rule moves: first into the bounds, then within reach, then back along the line to
the first free spot. If the whole line is taken, the station goes to the free spot closest to where
it is (`courseEnd`). So no station leaves the map, and a player who does not come back is parked alone,
after 7 days at most when the station has water.

Stations pass through each other on the way. Asteroids drift, so a parking spot keeps no distance from
them.

A course takes the `asteroidBeltTopUp` advisory lock after the station lock, as a returning hidden
station does, so no two stations choose the same spot.

### 3. A dry station waits and goes on by itself

The station burns what `consumes_per_unit` of the thrusters names while it moves, not in advance. When
it runs out, the station stops where it is and keeps its course and its parking spot. It moves on at the
instant at which some comes in. Too little water does not refuse a course.

`stationDriftTerm` does this in a step of its own between the start pass and the station factor, and
after every command. It writes a journal entry at the arrival. A stop writes none: the warning that the water
ran out says it already.

The burn is a whole number of millionths of a unit per millisecond, the closest to the speed times
the use per unit. At level 1 (4 units an hour, 1 water per unit) that is 3.6 water an hour instead of
4, at level 2 it is 7.2 instead of 6, and at level 8 it is 18, exactly. The interface shows the real rate.

### 4. The thrusters are a building with a role

`operational_rules.thruster` makes a building the thrusters. It is active while the station moves and
then makes `active_hps`, scaled to its level. It always draws its idle power only.

### 5. A hidden station gives up its spot

A station that is hidden after a month without a connection keeps no spot. When its player comes
back, the station is settled, parks in the free place closest to where it is then, and its course ends.

### 6. A course is set by dragging the station

On the map the player drags their own station and drops it. The course starts then, with no panel and no
confirmation, since a new course costs nothing. The owner asked for this. While the player drags, the map shows the end, the time
and the water, calculated by the same `courseEnd`. The places of the other stations may be 20 seconds
old, so the API may choose another end: the map then shows the one that the API gives.

## Consequences

- Whatever reads the position of a station must say at which instant. `stations.x` and `y` alone are
  wrong for a station on a course.
- The fast path of the factories skips no cycle while the station has a course and a job uses or makes
  what the course burns, since each cycle may stop the station or let it go on. Such a run is slower.
- Another player may see a dry station move on or stop up to two wake windows late, when that happens
  again within the half hour in which the journal stays quiet. Their client calculates from the last
  settled state. The station's own reads and commands settle first and are exact.
- A new station that is created at the same time as a course is set may choose a spot too close to its end.
  This was already possible for two new stations.

- A course can only be set with a pointer. The keyboard has no way to do it yet.
- A Trade Dock that was above level 3 before the thrusters came keeps its level and its contracts, but its next
  upgrade needs the thrusters.

## Alternatives considered

- **A direction without an end.** Absent players would all end at the border.
- **Coming back on the other side of the map**, as the asteroids do. The owner refused it.
- **Paying the water in advance.** The owner chose to burn it on the way.
- **Refusing a place that is taken.** The player would have to try again and again on a crowded map.
- **Storing the position at intervals.** It would need a tick, and the result would depend on it.
