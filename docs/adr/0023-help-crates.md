# ADR-0023: Players send each other help crates, for belt reputation

- **Status:** Accepted
- **Date:** 2027-01-01
- **Roadmap decision:** none
- **Supersedes:** none
- **Superseded by:** none

## Context

Players share the asteroids, the hubs and the weekly contract, but nothing that one player does is
for another one. The owner wants an interaction that is friendly, that needs nobody to be online at
the same time, and that brings players to look at each other on the map. It must not become a market
between players: the spread of the hubs is what takes money out of the game (ADR-0009).

The owner set these rules: a player picks one of three random crates, whose content depends on the
rank of their station; anyone who has the goods can send the whole crate with one click and a trade
ship; sending gives a belt reputation that grows with each crate; a player may ask twice a day, and a
request that nobody answers ends after 12 hours.

## Decision

### 1. The crates

`gameconfig/help.json` holds, for each station tier (`station_tiers` of `buildings.json`), a range of
value and the resources that a crate may hold. The value of a crate is that of its goods at
`base_value_credits`, and each of its two resources takes half of it. The tier, until now only a
look, is so the rank of the station. It is not a station level: nothing else depends on it (D5).

The three crates are drawn from a hash of the player, their last request and the tier. So nothing is
stored before the player picks one, and the offers change only after a request or with the tier.
The player's answer names a crate by a hash of its content, so they never ask for another one than the
crate they saw.

### 2. Two requests a day

A player has one open request at a time and makes at most `requests_per_day` (2) a day. The day
starts at `reset_hour_utc` (0) for everyone, as that of the daily gift. A request expires
`request_open_hours` (12) after it was made. Each counts for the day it was made, answered or not.
A player cannot withdraw one.

Nothing runs when a request expires: each read and the send compare `expires_at` with the clock. The
player gets no journal entry of it.

### 3. Sending a crate

The sender needs a Trade Dock, a free freighter that can carry the whole crate, and its goods. There
is no partial crate. The freighter flies to where the other station is at the launch, and home
empty. It is a trip like the others (`trade_trips`), with a third kind of destination and lines of the
side `help`.

The goods reach the receiver at the arrival, by a term of their own simulation (`help-crate.ts`), so
no transaction of the sender ever changes another inventory. They enter it above the storage
capacity too, as every other arrival (D7).

Sending locks both stations, in ascending id, and settles only the sender's. It writes the sender and
the arrival on the request, moves the receiver's wake event forward to the arrival, and adds a journal
entry for each. This extends the lock order of ADR-0003.

### 4. Belt reputation

A crate gives its sender one point of belt reputation per credit of its value
(`reputation_permille`). It adds to the score of the leaderboard as the reputation with Mars and the
Moon does (ADR-0022). The goods leave the sender's net worth, so their score stays the same and the
receiver's rises.

`station_net_worth.belt_reputation` holds the points, and the answered requests are their source: the
world bootstrap counts them again.

### 5. What others see

`GET /v1/map` and `GET /v1/map/ships` give the open request of every station, so a player sees who
needs help without an extra route. The map lights only the stations of the player's tier or a lower one,
whose crates they can more likely afford. Any other request can still be answered from the station's panel. The client hides a request at its `expires_at`. A change of a
request writes the row of its station, by which the second route finds it.

### 6. Bots

The live bots ask for help and send it, through the same routes and with the chances
`help_ask_permille` and `help_send_permille` of `gameconfig/bots.json`. Otherwise a new world would
answer nobody. A bot sends only what it can spare. The economy harness offers no help.

## Consequences

- Goods move between players without credits. A receiver gets two crates for each day's requests, so a second
  account can feed a main one with no more than any other player could. It has to produce the goods, and
  no rule stops it.
- Two accounts of one person can send each other crates for belt reputation. The same limit bounds it,
  and each crate lowers the net worth of its sender by as much as the points add. But they can send the same goods
  back and forth, and then both scores rise by the value of two crates a day.
- A stalled player gets water or parts from others, which softens a dead end.
- The crates are goods that are not sold to hubs, so a busy exchange lowers the sales a little. The
  harness does not measure it.
- The previous release cannot read a trip to another station, even a completed one: it answers an error
  to a player who sent a crate. Before a rollback, delete the rows of `trade_trips` with a
  `help_request_id`. A crate on its way is then lost. Nothing is live yet, so this release was not split in two.

## Alternatives considered

- **Free trade orders between players.** They would bypass the spread of the hubs and need an
  interface of their own.
- **A crate filled by several players.** The owner wants only whole crates. It would also need a
  reservation for each part.
- **Storing the three offers.** A row per player that only says what a hash already tells.
- **A cooldown after each request.** The first idea was one request every 12 hours. It moves the time
  at which a player can ask a little later each day.
- **Adding the goods to the receiver in the sender's transaction.** It would have to settle two
  stations and could not wait for the arrival.
