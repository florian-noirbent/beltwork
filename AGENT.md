# AGENT.md

This is the entry point for anyone, human or agent, who works on the code. It says what Beltwork
is, what is built today, and the rules the code follows. The other documents hold the detail and
are listed at the end.

## Project Mission

Beltwork is a browser-based, cozy automation and trading game set in the asteroid belt. Each
player runs a station, sends mining rigs to shared asteroids, processes what they bring back, and
trades with NPC hubs. It is also a portfolio project: code quality (SOLID, DRY, tests) and
documents that match the code matter as much as features.

- Game design: [`docs/beltwork_game_design_document.md`](docs/beltwork_game_design_document.md).
- How the MVP was planned and built, the design decisions, and the questions that remain open for
  the owner: [`docs/roadmap.md`](docs/roadmap.md). Its section 2 defines the MVP, and every item
  of it is merged.
- Setup, checks, database tests, commits, pull requests and migrations:
  [`CONTRIBUTING.md`](CONTRIBUTING.md).

## What Is Built Today

- **Start and identity.** A visitor without a session sees the landing page at `/`, which
  presents the game. A `Start now` button there and on the login page creates a guest player, their
  station and a session in one click. A guest can later add an email and password or link a
  Google account, and can rename themselves, without losing progress. Sign-in works with email
  and password or with Google.
- **Station.** The station screen is a canvas scene with building slots. A new station starts
  with a pre-built core (a fusion reactor, storage, a scanner and mining docks at level 1, the
  `startup_buildings` of `gameconfig/new-station.json`), so a new player can send a rig at once. A
  player can place one building of each type in a free slot and upgrade it up to its maximum
  level. Building or upgrading takes the cost of the level it reaches from the station's
  inventory, needs the building's prerequisites and a free construction queue (one job per
  station), and completes after the time of that level in the config, when the station is next
  settled. A factory may not be upgraded above the level of life support (`P4-05`). The API cancels a running construction or upgrade with a full refund
  (`PATCH /v1/station/buildings/:buildingId` with `{ "action": "cancel" }`), which the cancel
  button of a building panel sends (`P2-08`). An upgrade to level 5 or above (6 or above for
  storage) also costs station parts, and each docks level that adds a rig costs rig kits, so the
  assembler's advanced components have a use on the station (`P3-09`, `P5-07`). A player can move
  a building to another slot for free, where it swaps places with what stands there.
- **Map and mining.** The shared map is a canvas scene of the belt, with every station, trading
  hub and asteroid, and the week's Aldrin Cycler on its path. A player can scan an asteroid within the range of the station's built scanner, which
  grows with the scanner's level (`409 scanner_required`, `409 out_of_range`, decision D18), send
  mining rigs to an asteroid they have scanned (`409 scan_required`) from the mining docks (the
  docks level sets how many rigs can be out at once and how much each carries: the first trips are
  small and fast), and recall a rig. The map draws the scan
  range around the station and rings the asteroids inside it, and the asteroid panel previews the
  haul and the round trip of a rig sent now and says why a scan or a launch is disabled (`P5-06`).
  A rig flies out, mines at a rate scaled by the docks level and the asteroid's yield (`P5-02`),
  flies back, and its haul, fixed at launch ([ADR-0010](docs/adr/0010-mining-reservation.md)), is
  split into resources by the asteroid's composition. One rig mines an asteroid at a time, for all
  players: a station has one rig at an asteroid (`409 asteroid_has_rig`), and a rig that arrives while
  another one mines comes home empty
  ([ADR-0017](docs/adr/0017-one-rig-per-asteroid.md)). Asteroids deplete, and the
  belt replaces them: a world-scoped event tops it up to its target when a launch empties an
  asteroid and every hour (`P5-04`). A station whose player has not connected for 30 days is hidden
  from the map and frees its place; when the player comes back, it stands at the closest valid
  position to its old one.
- **Inventory and journal.** The station keeps an inventory, seeded from the starting kit in
  `gameconfig/new-station.json`. Every amount is a whole number of units (D3,
  [ADR-0004](docs/adr/0004-quantities-and-data-policy.md)). A journal page lists the station's
  events, and banners announce the new ones: completions, and warnings such as a factory job
  that became blocked. After an absence of more than 30 minutes
  (`AWAY_SUMMARY_MIN_ABSENCE_SECONDS`), the shell shows a "While you were away" dialog until the player closes it, which
  adds up the journal of the absence (resources mined, buildings finished, batches, freighter
  trips, warnings) and the results of the contracts the player delivered to that closed meanwhile,
  or says that nothing finished and names what stands idle (`P8-02`).
- **Storage capacity.** The storage building's level gives the station a capacity, and every unit
  takes its volume ([ADR-0007](docs/adr/0007-station-constraints.md), section 8). While the
  inventory takes more room than the capacity, no rig can be launched (`409 storage_full`) and the
  factory rules of the domain start no cycle, but nothing is lost: a rig's cargo arrives in full.
  The player can discard goods for nothing to make room (`POST /v1/station/inventory/discard`, the
  "Discard" button of the storage panel), so goods that no hub buys never block a station for good.
  A station without storage has no capacity; a new station has storage from the start. The web
  client's status bar shows the use against the capacity (`P4-06`), and its asteroid panel names
  the cause of a launch refused with `storage_full`.
- **Water and power.** A built fusion reactor and a built life support burn water all the time,
  exactly, whenever the station is settled ([ADR-0007](docs/adr/0007-station-constraints.md),
  sections 4, 6 and 10). The reactor generates its full power while the station has water and a
  lower baseline once it is dry. While `station_constraints.launch_power_check` of
  `gameconfig/buildings.json` is true, a rig is launched only when the station generates what its
  buildings other than the factories draw with the rig away (`409 insufficient_power`), so a
  station needs a built reactor to launch; a new station has one from the start. The web client's
  status bar shows generation against demand, and the reactor and life support panels the water
  burned and how long it lasts (`P4-06`); its asteroid panel names the cause of a launch refused
  with `insufficient_power`.
- **Heat and the factory speed.** Every building makes heat, more while it works, and the
  radiators remove it (ADR-0007, sections 5 and 7). A cycle that starts runs at the station
  efficiency factor of its instant: the lower of the power factor (generation against draw) and
  the heat factor (removal against heat), in thousandths, never below the floor
  `station_constraints.efficiency_floor` (0.25). A station without a reactor or without radiators
  therefore runs its factories at a quarter of their speed; the starter station has a reactor but
  no radiators, so the refinery requires them and a new player builds them from the starting kit
  before the first refinery (the balancing pass, `P7-12`), and radiators at
  level 1 cool one running factory (the pacing targets of `gameconfig/README.md`, checked by the
  constraint scenarios of `P4-08`). A running cycle keeps its duration, and
  construction is not slowed. While life support is dry, factories run at the floor whatever the
  power and heat, and nothing stops (`P4-05`). The station snapshot carries the factor and its
  one reason (`no_water`, `low_power` or `too_hot`, ADR-0007, section 7), which every running or
  blocked factory job repeats, and the web client shows both in its status bar and its factory
  panel (`P4-06`). A factory's next level names the life support gate before an upgrade is
  refused for it.
- **Credits.** Every new player gets a wallet with the starting credits of
  `gameconfig/new-station.json` (none today), paid from the world's treasury through a double-entry ledger
  ([ADR-0008](docs/adr/0008-currency-and-ledger.md)). `GET /v1/wallet` and
  `GET /v1/wallet/entries` read it. A player earns and spends credits by trading with the hubs
  (below). The shell header of the web client shows the balance and the credits in transit, and
  pressing them opens the ledger entries in a side panel.
- **Hubs.** The world bootstrap creates the trading hubs of `gameconfig/hubs.json`, each with a
  ledger account and its commodities at their target stock ([ADR-0009](docs/adr/0009-hub-markets.md)).
  `GET /v1/hubs` shows their stocks, price estimates, 24-hour price change and traded volume, and
  `GET /v1/hubs/:hubId/commodities/:resource/history` the price history of a commodity, from the
  prices stored with each trade. The market page of the web client (`/market`) shows them.
- **Trade.** A station with a built Trade Dock sends a freighter to a hub and back
  (`POST /v1/trade/trips`): the trip sells goods of the station, buys goods of the hub, or both.
  The commit prices every line on the hub's stock, under the hub's lock, and moves the stock at
  once, so the price is final and the next trader is priced on the new stock. The proceeds reach
  the wallet when the freighter arrives at the hub and the goods bought reach the inventory when it
  is home, also while the player is away. `POST /v1/hubs/:hubId/quotes` estimates a trip and
  `GET /v1/trade/trips` lists the player's trips. The market page (`/market`) builds a trip with a
  live estimate priced in the browser with the domain's hub pricing, and commits
  it in one step within the player's price tolerance: only a price that moved further asks for a
  confirmation. The Trade Dock panel of the station shows the freighters, the
  trips and the commission, and the storage panel has a "Sell" shortcut to the market. On the map,
  a hub's panel shows its prices, its distance and the round trip of a freighter and opens the
  trip builder of the hub, and the freighters on their trips are drawn like rigs. The market
  has no cap per line or per player: the price curve, the stock limits and the freighters' cargo,
  number and travel time bound it. A sale that would pay nothing is refused, and the trade routes
  have a rate limit of their own ([ADR-0013](docs/adr/0013-market-abuse-guards.md), `P7-07`).
- **Live updates.** While a page of the shell is visible, the browser holds one Server-Sent Events
  stream, `GET /v1/stream` ([ADR-0014](docs/adr/0014-live-updates-over-server-sent-events.md)):
  the API tells it when the player's journal grew, and the journal banners then load, and sends it
  each message of the world chat, from PostgreSQL `LISTEN/NOTIFY` (`P8-10`). The chat polls
  while the stream is not open, and an open map reads the other players' ships every 20 seconds. The market and contracts pages load when they open and when the
  player starts a new trip.
- **Production.** The API starts and stops a factory job in the refinery or the assembler
  (`PUT` and `DELETE /v1/station/buildings/:buildingId/production`,
  [ADR-0006](docs/adr/0006-factory-jobs.md)): a blueprint runs continuously or for a batch of
  cycles, each cycle takes its inputs at its start and adds its outputs at its end, and a factory
  that lacks inputs or storage waits. The station simulation replays the cycles, so production
  goes on while the player is away. A new player's starting kit pays for life support, which the
  refinery requires, and the first rig home brings what the refinery costs: the first-hour scenario
  (`packages/domain/test/scenarios/first-hour.test.ts`) checks that a refinery stands within 20
  minutes. The refinery and the assembler share the station's factory panel, which starts and
  stops a job and shows its cycles (`P3-06`).

- **Guided first session.** The shell's sidebar lists the objectives of
  `gameconfig/objectives.json` (`P8-01`): send a rig, build life support, the radiators and the
  refinery, refine metal plates, upgrade a building, build a Trade Dock, sell at a hub and upgrade
  further. `GET /v1/objectives` marks an objective done from the first entry of the player's
  journal that its goal names, so the list blocks nothing. No objective names a contract (D30).
  Once they are all done, the list "Unlock contracts" (`contract_steps` of the same file) takes
  their place until the Trade Dock reaches the level that opens the contracts.
- **Web resilience and accessibility.** Every page of the web client renders inside its own
  error boundary and shows its requests with shared loading, error and empty states. The keyboard
  reaches everything: a list over each canvas opens the map and station panels, which are dialogs
  with Escape and a focus trap like the "While you were away" dialog and the menu drawer of a
  tablet. Component tests run axe on every page, and a test checks the contrast of the palette
  (`P8-03`, `docs/web_architecture.md`, section 10.1).

- **Contract weeks.** Every week has one delivery contract, of Mars and the Moon in turn, and an
  Aldrin Cycler that crosses the map ([ADR-0011](docs/adr/0011-delivery-contracts.md),
  [ADR-0022](docs/adr/0022-one-contract-a-week-and-reputation.md)). The world bootstrap creates the current
  week, and a world-scoped event (`contracts.week.open.v1`) opens the next one at its boundary: the
  cycler's path is drawn from `gameconfig/contracts.json`, and the contract is sized from the
  previous one of its template and the daily active players of the week before. Every
  authenticated request, but those of a page that nobody uses, records the player's connection (`players.last_seen_at` and one row per
  UTC day), which is what counts the daily active players. The station settle already applies a
  delivery trip to the cycler from its stored rows (`P6-17`): the reward moves to the wallet at the
  meeting and the freighter is free at its return. `GET /v1/contracts` shows a week's contract
  with its progress and leaderboard, `POST /v1/contracts/quotes` estimates a delivery, and
  `POST /v1/trade/trips` with the destination `cycler` commits one (`P6-18`): the goods leave the
  station for good, the contract's progress rises at once, and a station needs a Trade Dock of at
  least `min_trade_dock_level`. `GET /v1/trade/trips` and the market page's trip list show the
  delivery trips beside the trips to hubs. The contracts page of the web client (`/contracts`)
  shows the player's reputation, the week's contract and the form that sends a delivery, with the
  cycler's reach from the station computed in the browser. The boards of past weeks are on the
  leaderboard page. The shell links to the contracts page only at the Trade Dock gate (`P7-10`).

- **Reputation.** Each credit that a contract pays gives a point of reputation with the issuer's operator, Mars or
  the Moon. The creation of a week gives the best fifth of the contributors of the week before half of
  their points again. The values are in `reputation` of `gameconfig/contracts.json`
  ([ADR-0022](docs/adr/0022-one-contract-a-week-and-reputation.md)).

- **Help crates.** The control tower of the station shows the station's rank and offers three crates of goods
  (`gameconfig/help.json`), whose value follows the rank. A player may ask the others for one of them twice a
  day; the tower glows green while they can. Their station then glows green on the maps of players of the same or a higher rank, until another
  player sends the whole crate with a freighter or 12 hours pass. The sender gets its value as belt reputation
  (`GET /v1/help`, [ADR-0023](docs/adr/0023-help-crates.md)).

- **Leaderboard.** The leaderboard page (`/leaderboard`, `GET /v1/leaderboard`) ranks
  every player by a score: the net worth plus the reputation. The net worth counts credits, goods and the paid building levels at their base value
  ([ADR-0012](docs/adr/0012-net-worth-leaderboard.md), `P7-08`). Each settle stores its
  station's net worth in `station_net_worth`, where the deliveries and help crates add the reputation, the world bootstrap counts every row again at the
  config's values, and the board reads the stored rows through an index on every request, with no
  cache.

- **World chat.** Every page of the shell has a chat bar at the bottom, which opens one conversation
  shared by all players (`GET` and `POST /v1/chat/messages`). A message is plain text of at most 280
  characters under the author's display name, checked by the Jev decision model before it is posted. A player may send 5 per 30 seconds,
  and a refused message bans its author from posting, for a minute the first time and twice as long each
  further time. A player can block another one, whose messages the client then hides, and report a message:
  the publisher gets an email whose link removes messages or stops the author from posting
  (`docs/architecture.md`, section 4.22). Messages are
  deleted after 30 days. New ones arrive through the live update stream.

- **Store and VIP.** `/store` sells a starter pack, once and for a limited time after the Trade Dock is
  finished, and a monthly VIP subscription: waiting builds and mining trips, faster constructions and
  flights ([ADR-0016](docs/adr/0016-store-and-vip.md), `gameconfig/shop.json`). The payment form is
  Stripe's, inside the page: a player never leaves the game to pay. Only the signed webhook gives
  what was bought, under the station lock. The phone apps buy the same products through Apple and
  Google ([ADR-0019](docs/adr/0019-app-store-purchases.md)): the API reads each purchase from the store itself. `SHOP_ENABLED` is off by default. Whether it is on or off,
  the store also gives every player who has built a refinery one free random gift a day, credits or a
  raw material. It resets at the same hour for everyone, a popup introduces it, and the Store button
  glows while a gift waits.

- **Accounts and site.** A player can reset a forgotten password by email and delete their account,
  which ends a subscription and deletes the station. `GET /v1/site` tells who publishes the game, and
  the contact form writes to them by email. The mail server and the publisher's details
  are settings (`docs/deployment.md`, "Email and legal details"). The deploy workflow holds what the
  owner chose to publish: never write the street address or another private detail in the repository.
  The store cannot be on in production without them.

- **Bot players.** A separate process (`apps/api/src/bots.ts`, `npm run dev:bots`) plays bot players
  while fewer than 50 real players are active a day
  ([ADR-0015](docs/adr/0015-bot-players.md)). It creates and retires them, plans their sessions from
  the profiles of `gameconfig/bots.json`, and plays each session (`packages/bots`) through the public
  API, injected in process. `bot_players` is the only place that tells a bot from a player: never read
  it in a route or show it to a player. Players get no notice that bots exist. A bot speaks as the
  character that the model wrote for it, and never claims to be a human or denies being a bot.

- **Statistics.** The API records play sessions with their platform and the player's status, and an hourly
  event copies milestones, trades and daily progress into the `analytics_*` tables
  ([ADR-0021](docs/adr/0021-analytics-in-the-database.md)). They outlive the player, without a link to them.
  No route reads them. Dashboards read the views of the schema `analytics`, where `is_bot` tells the bots
  apart.

- **Music and sound.** The shell loops a quiet ambience and plays a sound for the game's moments, such
  as a rig that comes home. The account page mutes the music and the sound effects separately, on this
  device (sources of the files: `apps/web/src/features/audio/files/README.md`).
- **Languages.** The game, its site and its emails are in English and French, each page with its own address
  (`/fr` in front for French). A browser opens in its own language, and a selector on the account page, the login page and the
  site changes it. Every text a player reads is in `locales/<language>.po`: see
  [`docs/translations.md`](docs/translations.md) before you add one (ADR-0024).
- **Phone apps.** `apps/mobile` puts the web client in an Android and an iOS app with Capacitor
  ([ADR-0018](docs/adr/0018-phone-apps.md)). An app signs in with a bearer token instead of the cookie,
  and sells through the store of the phone only. When the player leaves it, it tells the phone when to report rigs, freighters
  and buildings (`apps/web/src/native`), with a switch on the account page. Players keep an old version for weeks, so a change of a contract must stay
  compatible with the apps already released, or `MIN_APP_BUILD` must turn them off.

The map draws every player's rigs and freighters (`GET /v1/map/ships`), those of the others smaller and
dimmer, and never tells which belong to a bot.

The map draws the week's cycler on its path from side to side, moved in the browser with
`cyclerPosition` of the domain and no request, and the freighters of delivery trips on their way to
the meeting point and back. `GET /v1/map` creates the current week on its first read, like the
contract routes. The cycler's panel shows the time left in the week and the cycler's reach from the
station, and at the Trade Dock gate the week's contracts with their "Deliver" links (`P7-11`).

## Identity and Authentication

- The landing page and the login page have a `Start now` button that creates a guest.
- A request without a valid session cookie never creates a game: the client lands on the login
  page.
- The server sets a signed session cookie (`HttpOnly`, `SameSite=Lax`, and `Secure` in
  production). It holds a random session token, and the `sessions` table maps the token to the
  player. The server never trusts a player id sent by the client.
- The phone apps cannot use the cookie. They get the same token in a response header and send it as a
  bearer token (ADR-0018). The API reads each from its own kind of client only.
- A guest gets a generated display name (for example `Calm Prospector 0421`).
- The account settings let a player set an email and a password, link a Google account, and
  rename the display name. Upgrading a guest to an account keeps all progress.
- A player who forgot their password sets a new one through a link sent by email, which works once and
  for one hour and signs every other browser out. A player can delete their account in the API
  (`POST /v1/settings/account/delete`), with their password if they have one.

## Architecture Constraints

- No global game tick and no per-second loop on the server (roadmap decision D1, ADR-0001). The
  backend does work only on an HTTP request or when a scheduled domain event is due (for example
  an upgrade or a mining trip that completes).
- A station is settled on request (ADR-0003): every read and command, and every event handler,
  first brings the station to its effective time in one locked transaction, with the pure
  simulation of `packages/domain`, and keeps one wake event (`station.wake.v1`) at its wake instant
  (`P1-07b`; `nextWakeAt`, `P3-08`). Domain events are rows of the `domain_events` table, run by an agent that polls
  every 10 seconds, in the worker process or in the API (`P1-08`). Since `P5-09` mining is part
  of that simulation too, so a rig comes home with its cargo on any read after its return.
- API code reads the current time only from `services.clock.now()` (`apps/api/src/clock.ts`). A
  lint rule forbids `Date.now()`, `new Date()` without arguments and the database clock.
- The server never pushes game state: updates reach the browser when a page loads, after a command,
  and when the web client refreshes at the station's next change (`next_change_at` of the
  snapshot, `P3-08`). The live update stream (ADR-0014) tells the browser that the journal
  changed, which it then reads through the usual route, and carries the messages of the world chat.
  There is no WebSocket.

## Stack

- Frontend: React, TypeScript, Vite, React Router, Tailwind CSS. The station and the map are
  drawn on `<canvas>`, and panels and forms are HTML.
- Backend: Node.js, TypeScript, Fastify.
- Database: PostgreSQL, with Drizzle ORM and Drizzle migrations.
- Validation: Zod, for the game config, the environment and every HTTP request and response.
- Tests: Vitest (with Testing Library in the web client), and Playwright for the end-to-end
  golden path in `e2e/`, against the production stack of `deploy/` (`P8-04`, `P8-07`).
- Node.js 26, pinned in `.nvmrc`.

## Module Boundaries

- `apps/mobile`: the Android and iOS projects around the web client.
- `apps/web`: React client. It renders API state and sends player actions; it does not decide
  game outcomes.
- `apps/api`: HTTP API and domain event processing. It owns the database schema and the
  migrations, and it is the only part that talks to the database.
- `packages/bots`: the behaviour of a bot player, with no I/O of its own. The bots process of
  `apps/api` implements its ports (`docs/architecture.md`, section 4.23).
- `packages/game-config`: schemas, typed catalog and loader for `gameconfig/*.json`.
- `packages/contracts`: Zod schemas and types for every HTTP request, response and error body.
- `packages/domain`: pure game rules, with no I/O, clock or random source of their own. It holds
  the construction rules of Phase 2 (cost, duration, prerequisites, level cap and queue, called by
  the build and upgrade commands), the storage capacity of Phase 4 (`P4-02`, called by the simulation and the mining
  launch), the hub pricing of Phase 6 (called by the hub state of the API), the delivery contract
  rules of Phase 6 (the week, the cycler path and the sizing are called by the creation of a
  contract week; the delivery rules by the contract routes and the delivery commit), and
  the station simulation (`simulateStation` and `nextChangeAt`, `P1-07a`, and the wake instant
  `nextWakeAt`, `P3-08`), which the settle use
  case of `P1-07b` (`apps/api/src/application/settle-station.ts`) calls, and the mining state
  machine (`P5-01`), whose transitions the mining commands and event handlers call. Its
  `test/scenarios` play scripted sessions of these rules on the repository's config (`P2-07`), and
  its `test/harness` plays bot players through them for simulated weeks and reports the economy
  they make (`P7-06`, `npm run economy:simulate`).

- `e2e`: the Playwright end-to-end suite (`P8-04`). It drives the web app and reads the API over
  HTTP. It imports only types from `@beltwork/contracts` and three import-free modules of the
  web client: the camera and the layout (`mapCamera.ts`, `slotLayout.ts`), so it clicks the
  canvases where the pages draw, and `creditsFormat.ts`, so it reads the credits as the header
  writes them.

There is no `packages/db`: only the API uses the database (ADR-0002). The target layering and its
import rules are in section 3.1 of the roadmap.

## Engineering Rules

- Keep game logic deterministic and server-authoritative.
- Store timestamps in UTC and compute with the server clock.
- Make event handling idempotent: applying the same event twice changes nothing.
- Prefer append-only records for what happened (domain events, journal entries), for
  traceability.
- No game number lives in code: it belongs in `gameconfig/`, with a schema entry and a line in
  `gameconfig/README.md`. The config files are the reference for every content value.
- Add tests for every behaviour, and test the economy maths and the time-based rules first.
- Put world setup (the asteroid belt, the ledger's system accounts, the hubs, the current contract
  week) in the idempotent world bootstrap
  (`npm run world:bootstrap`, `apps/api/src/services/world-bootstrap.service.ts`), not in routes
  or migrations.
- Every migration preserves player data and keeps the previous release working: no wipe, no
  `db:reset`, existing rows converted and new concepts backfilled (`docs/deployment.md`,
  "Migrations preserve player data").
- Section 3 of the roadmap lists the standards every pull request follows. `npm run check` must
  pass, and the API tests must pass against PostgreSQL (root `README.md`, "Test database").

## Documentation

Keep these files true to the code. A change that makes one of them stale updates it in the same
pull request:

- `README.md`: what Beltwork is, screenshots, a tour, the architecture, setup, commands, CI and
  Docker.
- `CONTRIBUTING.md`: setup, checks, tests, commits, pull requests and migrations.
- `docs/beltwork_game_design_document.md`: the game design.
- `docs/roadmap.md`: the plan, the design decisions and the status of the work.
- `docs/architecture.md`: the API architecture.
- `docs/web_architecture.md`: the web client architecture.
- `docs/route.md`: every HTTP route.
- `docs/security.md`: the threats, the controls that answer them and the known risks.
- `docs/database.md`: every table and index.
- `docs/deployment.md`: the production stack, releases, rollback and backups.
- `docs/style-guide.md`: lint and formatting rules.
- `gameconfig/README.md`: the game config files.
- `apps/web/README.md`: the web client workspace.
- `apps/mobile/README.md`: building the phone apps.
- `AGENT.md`: this file.

Significant design decisions are recorded as ADRs, see [`docs/adr/README.md`](docs/adr/README.md).

## Git LFS Asset Policy

- Git LFS is used for game asset binaries.
- Exception: the documentation screenshots of `docs/images/` are plain Git files (a line of
  `.gitattributes` turns the LFS filter off for them), so that GitHub renders them in `README.md`
  whatever the state of the LFS server.
- The same goes for the store art, the icons of the phone apps, and the music and sounds of
  `apps/web/src/features/audio/files/`, so that a build needs no LFS for them.
- Tracked extensions: `*.png`, `*.jpg`, `*.jpeg`, `*.webp`, `*.gif`, `*.psd`, `*.aseprite`,
  `*.wav`, `*.mp3`, `*.ogg`, `*.flac`, `*.mp4`, `*.webm`, `*.glb`, `*.gltf`, `*.fbx`, `*.obj`,
  `*.blend`, `*.ttf`, `*.otf`, `*.zip`, `*.7z`.
- Policy: future commits only; no history rewrite or migration in this repository unless
  explicitly requested later.
