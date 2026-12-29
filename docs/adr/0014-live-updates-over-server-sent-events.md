# ADR-0014: Live updates over Server-Sent Events

- **Status:** Accepted (by the owner on 2026-12-22)
- **Date:** 2026-12-16
- **Roadmap decision:** D12 (roadmap item `P8-10`)
- **Supersedes:** none
- **Superseded by:** none

## Context

_Amended on 2026-12-23: the `chat` event carries its message (section 2),
the `hub_prices` event is removed, since no page used it, and the contracts page no longer polls
(section 6)._

_Amended on 2026-12-24: one timer and one query serve the heartbeats and the session checks of all
streams (section 5)._

Decision D12 of the roadmap chose polling plus a due-time refresh for the MVP, behind one hook, so
that the transport could change later, and named Server-Sent Events with PostgreSQL
`LISTEN/NOTIFY` as the transport if push were added. The optional roadmap item `P8-10` adds that
push for two kinds of change: journal entries and hub prices. This record closes D12.

What exists before this record:

- The web app polls the market page's data (`useMarketFeed`: the hubs with their prices, the
  player's trips and the wallet) every 10 seconds while the page is visible (`usePollingFeed`), and
  the contracts page's data the same way (`useContractsFeed`).
- The station's own changes are not polled: `useStationState` reloads the station at its next
  change (`next_change_at`), and every reload raises a refresh revision that makes the shell's
  completion banners (`JournalNotificationsProvider`), the wallet and the objectives load again.
- Two processes write: the API, which settles stations on request and runs the commands, and the
  worker, which runs the domain events, including the wake of a station (ADR-0001, ADR-0003). A
  journal row can therefore be written by a process that holds no connection to the browser.
- A journal row is written only through `DrizzleStationJournal.append`, inside the transaction of
  the settle or the command, under the station lock. A hub's prices move only when its stock or its
  parameters change, through `DrizzleHubRepository` (`insertCommodity`, `updateParameters`,
  `updateStock`), under the hub lock.
- The security pass (`P8-06`, `docs/security.md`) sends security headers on every response, checks
  the `Origin` of state-changing requests, and rate-limits every state-changing route on a budget
  per client address. Reads were neither checked nor limited.

## Decision

### 1. Transport

The API serves one Server-Sent Events stream, `GET /v1/stream` (`apiRoutes.stream.open`), and the
web app opens it with the browser's `EventSource`, with credentials. The server only sends, so a
WebSocket would add a protocol, a proxy upgrade and a library without a benefit. One stream per
visible tab carries every kind of update; the web app opens no other.

### 2. An event says what changed, except a chat message, which it carries

- `journal` (data `{}`): rows were added to the journal of the stream's player. It carries no game
  state.
- `chat_removed` (data `{}`): messages of the world chat were removed, so the client loads it again.
- `chat` (data `{ "message": {...}, "previous_id": ... }`): a message was posted to the world chat.

Their schemas are `streamEventSchemas` of `@beltwork/contracts`.

On a `journal` event the web app loads the new entries through their route. The stream therefore
never duplicates a read model, never needs an authorisation of its own per row, never sends a body
larger than the 8000 bytes `NOTIFY` allows, and a missed event costs only freshness: the next load
reads the whole state.

A chat message has none of these costs: it is at most 280 characters, never changes and is the same
for every player but for `is_own`, which each stream gets for its own player. Without it in the
event, each message would make every open browser send a request at the same moment. `previous_id`
is the id of the message just before it, read under the lock that orders the posts. A browser
appends the message when it holds that one; otherwise it missed something, and loads what follows
the last message it holds. Ids alone would not show a gap, since a post that rolled back uses one
up.

### 3. Notifications in the transaction of the write

The adapters that write the data send a notification on the PostgreSQL channel
`beltwork_live_updates` (`LIVE_UPDATE_CHANNEL`, `infra/live-update-channel.ts`) with
`pg_notify`, in the transaction of the write:

- `DrizzleStationJournal.append` sends `{ "kind": "journal", "player_id": ... }` when it writes at
  least one row;
- `postChatMessage` sends the kind `chat` with the `message`, its `previous_id` and the `author_id`,
  which sets `is_own` and never reaches a browser.

PostgreSQL delivers a notification only when its transaction commits, in commit order, and
delivers the same payload sent twice in one transaction once. So a rolled-back write is never
announced, and a browser that loads after an
event reads the committed state. It does not matter which process wrote: the worker's writes are
announced like the API's. The notification is sent from the adapters, not from a database
trigger, so that it is visible in the code next to the write it announces and needs no migration.

### 4. One listener per API process

Each API process holds one dedicated connection outside the pool that runs
`LISTEN beltwork_live_updates` (`PgLiveUpdateListener`, `infra/live-update-listener.ts`). It
connects when the first stream opens. `LiveUpdateStreams` (`http/live-update-streams.ts`) keeps
the open streams of the process and pushes to them:

- a `journal` notification to the streams of its player only;
- a `chat` notification to every stream, at once.

When the listening connection is lost, the notifications sent meanwhile are lost too, so every
open stream is closed. Each browser opens its stream again after the `retry:` delay and loads its
data again when the stream opens (section 6), and the first new opening connects the listener
again. The worker serves no stream and never listens.

A connection that only listens sends nothing, so one that died without a word (a network device
dropped the idle connection, the database host vanished) would look alive while no notification
arrives, and the open streams would keep the browsers from polling. The listener therefore probes
its connection with `SELECT 1` every 30 seconds (`LIVE_UPDATE_LISTENER_PROBE_MS`); a probe that
fails, or does not answer within the same time, loses the connection like an error does.

### 5. The stream follows the controls of `P8-06`

- **Session.** The route authenticates the session cookie before it opens a stream, like every
  route (`requireSessionOfPoll`, `401 unauthorized`), without recording a connection of the player (see
  Presence). One timer per process, which runs only while a stream is open, beats every
  `STREAM_HEARTBEAT_MS` (default 25 seconds). It sends every stream a comment line, which keeps
  proxies from closing an idle connection, and checks the sessions of all streams with one query
  (`findActiveSessionIds`). A stream whose session is gone (logout, expiry) or was replaced by
  another session is closed. A check that fails closes every stream it covered, since none may
  outlive its session unchecked; the browsers open them again after the `retry:` delay.
- **Presence.** The heartbeat's check reads the session and writes nothing: it does not record a
  connection of the player. A connection is an authenticated request of the browser (ADR-0011,
  section 4), and a heartbeat is the server's own timer. So the rule of `P8-02` holds unchanged
  with the stream: a tab that sends no request for longer than the minimum absence records one at
  its next request, and a tab left open counts as active for the contract budgets (D32) only on
  the days it sends a request. The opening of a stream records none either, since the browser opens a
  broken stream again by itself (changed on 2026-12-29).
- **Origin.** A route whose contract is `stream` gets the origin check of state-changing requests
  (`isAllowedRequestOrigin`): opening it authenticates the session and holds a connection and one
  of the player's stream slots, which a page of a sibling subdomain could otherwise do with the
  player's `SameSite=Lax` cookie even though CORS keeps the events from that page.
- **Rate limit.** Opening the stream draws on a fourth budget, `stream`
  (`STREAM_RATE_LIMIT_MAX`, default 30 per `STREAM_RATE_LIMIT_WINDOW_MS`, one minute), counted
  per client address before the session is checked, so a client that reconnects in a loop is
  slowed down. An open stream counts once.
- **Limits.** A player holds at most `STREAM_MAX_PER_PLAYER` (default 4) open streams and a process
  at most `STREAM_MAX_TOTAL` (default 1000); a further opening answers `429 stream_limit_reached`,
  and that tab polls.
- **Headers.** The response carries the security headers and the CORS headers of every response,
  and `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform` and
  `X-Accel-Buffering: no`, so that no cache keeps it and no proxy buffers it.
- **Shutdown.** The server ends every open stream before it closes (`preClose`), so open streams do
  not hold a deployment's shutdown.

### 6. Polling stays the fallback

`LiveUpdatesProvider` (`features/liveUpdates`) holds the stream in the authenticated shell and
reports its status: `unavailable` (no `EventSource`), `closed`, `connecting` or `open`. The stream
is open only while the page is visible, like the polls.

- `useLiveFeed` is `usePollingFeed` with its interval stopped while the stream is open. When the
  stream opens, the feed loads once, since a change made before the stream listened would otherwise
  be missed; when it closes or breaks, the feed loads at once and polls again. The world chat uses
  it.
- The market feed (`useMarketFeed`: the hubs and the trips, which the market page, the
  map and the Trade Dock panel read) follows neither the stream nor a poll. It loads when its page
  opens, and the market page loads it again after a sent trip and when a freighter is home.
  Hub volumes are meant to be large enough that a price moves slowly, and the commit of a trip
  prices it again on the server and refuses a line worse than its limit, so a table a few minutes
  old costs no bad trade. A first version loaded the market at every `journal` event and at every
  event of a hub price change (`hub_prices`, removed since), and while the stream was closed polled
  it every 10 seconds; on a busy server that reloaded the page almost without pause, since every
  trade on any hub and every settle of the player's station announced a change.
- The contracts feed (`useContractsFeed`: the contracts page, the trip to the cycler and the
  cycler's panel on the map) works the same way: it loads when its page or panel opens, after the
  player's own delivery. The deliveries of other players show at the next load,
  and the commit checks the demand left of a contract on the server.
- The other players' ships on the map (`useMapShips`, added on 2026-12-29) are polled every 20 seconds
  while the map is visible, stream open or not, and each poll gets only what changed since the last. An event for every launch in the world would reach
  every open map, and a launch may show a few seconds late.
- `JournalNotificationsProvider` loads the new entries at each `journal` event, besides the station
  refreshes it already followed.
- A broken stream is opened again by the browser after the `retry:` delay (`STREAM_RETRY_MS`, 5
  seconds). A refused one (`401`, `429`, a `5xx`) is given up by the browser, and the provider
  opens a new one after 5 seconds, then 15, 60 and 300 (`LIVE_UPDATES_RETRY_DELAYS_MS`); an open
  stream resets the count.

## Consequences

- The market page and the trade panels show the prices of the moment they opened, or of the last
  trip sent or home, and send no other request while the player watches them. A price change made by another
  player meanwhile shows only when the player sends a trip. The journal banners
  appear when the worker writes the entry, even before the browser's own refresh at the station's
  next change.
- Every API process holds one more database connection while any stream is open, and one open
  HTTP connection per visible tab. The limits of section 5 bound both.
- The heartbeat reads the sessions of the open streams with one query every 25 seconds, and none
  while no stream is open, and writes nothing. An open stream alone does not make its player present. A visible market
  page used to poll every ten seconds, which kept its player connected; it now sends a request
  only when it opens and when the player acts, so a player who watches a market for longer than
  `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` without acting is recorded as back from an absence at the
  next request, as on the station page before. The alternative, recording a connection at every
  heartbeat, was rejected: every tab left open and visible would count as an active player every
  day and raise the contract budgets (D32), and no "While you were away" summary would follow a
  tab left open on any page, which changes two game rules through a transport. For the same reason
  the poll of the ships on the map records no connection (`requireSessionOfPoll`), and the map loads
  again for a new station or asteroid only while the player uses the page. Since 2026-12-29 no
  request of a tab that is hidden, or without input for five minutes, records a connection: the web
  app marks it with the header `x-player-idle`. Until then a tab left open connected its player at
  every change of the station, and its return showed no summary.
- The limits and the rate limit are kept in the memory of each API process, like the rate limits
  of `P8-06`. Several API processes each allow `STREAM_MAX_PER_PLAYER` streams to one player.
- The duration histogram of the HTTP metrics records each stream for as long as it stayed open,
  under its own route label (`/v1/stream`), so it does not change the durations of the other
  routes.
- A deployment's Content-Security-Policy must allow the API origin in `connect-src`, which
  governs `EventSource` as it governs `fetch`, and a reverse proxy in front of the API must not
  buffer `text/event-stream` responses and must keep a connection idle for longer than the
  heartbeat. The production stack of `P8-07` meets both: the web app and the API share one origin,
  so `connect-src 'self'` covers the stream, and its Caddy proxy flushes an event stream as it
  comes (`docs/deployment.md`).
- The progress of a contract on an open page is that of its last load. A `contracts` event written
  by the delivery commit could refresh it if that is ever wanted.
- Rules for later changes: a new writer of `player_journal_entries` or `chat_messages` must go
  through the code above (or send the same notification in its
  transaction); a new event is added to `streamEventSchemas` first; and a new feed that the stream
  replaces uses `useLiveFeed`, so it keeps its polling fallback. An event carries its data only when
  the data is small, does not change and is the same for every player who receives it.

## Alternatives considered

- **Polling only (D12, option a).** Kept as the fallback and as the behaviour of every browser
  without the stream. Alone, it shows a price change up to ten seconds late and costs one request
  per visible page every ten seconds whether anything changed or not.
- **WebSocket (D12, option c).** The browser sends nothing on this channel, so a two-way protocol
  adds an upgrade path through every proxy, a library and a message protocol of its own, for no
  benefit over a stream of text events with automatic reconnection.
- **Events that carry the new game state** (the journal rows, the new prices). They would duplicate
  the read models of the journal and the hubs in a second format, need the authorisation of each row
  in the stream, hit the 8000-byte limit of `NOTIFY` for a trip of many lines, and still need a full
  load after every gap. A short event followed by the usual request has none of these costs.
- **A database trigger that sends the notifications.** It would catch every writer, including SQL
  run by hand, but it moves behaviour into a migration where a reader of the adapter does not see
  it. Each table has a single writer in the code, which sends it.
- **Polling the database from the API instead of `LISTEN`.** It would need a change feed (a
  sequence or a timestamp per row) and a poll per process, and would add the latency it is meant
  to remove.
- **Closing the oldest stream when a player opens one too many.** Two tabs over the limit would
  then close each other in turn, each reconnecting after its `retry:` delay. Refusing the newest
  lets it poll instead.
- **Checking the session only at the opening.** A stream opened before a logout or a sign-in on
  another account would keep pushing the old player's journal events for as long as the tab stays
  open.
