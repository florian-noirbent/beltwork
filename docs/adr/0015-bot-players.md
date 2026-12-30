# ADR-0015: Bot players

- **Status:** Proposed
- **Date:** 2026-12-22
- **Roadmap decision:** none. The owner asked for bot players and decided sections 1 and 6.
- **Supersedes:** none
- **Superseded by:** none

## Context

Beltwork is a shared world: the hubs' prices, the asteroids, the contracts and the leaderboards
only live when several people play. A new world has few players, so the first ones meet static
markets and contracts that nobody fills. The owner wants a floor of 50 daily active players, with
bots that make up for the missing ones and leave as real players arrive.

The economy harness of `packages/domain/test/harness` plays the same bot behaviour (`@beltwork/bots`)
on the pure rules, through an API of its own that answers in memory, with no account or clock. It
measures the economy and cannot play in the live world.

## Decision

### 1. What bots are for

Bots fill the gap between the real players of the last 24 hours and
`population.min_daily_active_players` of `gameconfig/bots.json`. Each has a profile of that file,
which sets when it plays, for how long and what it aims at. On five days a week it plays sessions of
about 15 to 40 minutes, one or two a day for a casual miner and up to seven for a hauler: a language model, when one is configured, reviews its strategy at the start and
may chat, and deterministic rules act on the strategy (`packages/bots`).

A new bot starts with the default strategy of its play style, which is tuned to earn well. The model
changes it: a field that its answer leaves out or gets wrong keeps its value, so a poor answer costs
little and no answer costs nothing.

### 2. A process of its own that uses the public API in process

`apps/api/src/bots.ts` is a third long-running process beside the API and the worker. It builds the
API's Fastify server without listening and injects the bots' requests into it (`app.inject`,
`bots/game-api.ts`). A bot therefore meets the same routes, validation, locks, idempotency and rate
limits as a browser. It has no other way to act on the game, so a rule can never hold for players
and not for bots.

- The process creates the bot's session row and signs its cookie itself (`signInBot`). There is no
  sign-in route, token or header for bots, so nothing on the network can be attacked to become one.
- Rate limits are counted per process, so bots take nothing from the players' budgets. Each bot
  has a client address of its own, so bots share no budget either.
- Its server does not check chat messages with Jev (`bots/bots-server.ts`). The owner decided that the
  check is for players only.
- It runs no domain event agent. The commits of bots notify the browsers like any other, because
  live updates travel through PostgreSQL (ADR-0014).
- One process plays at a time. It holds a session-level advisory lock on a connection of its own
  (`bots/leader-lock.ts`); others wait and take over when that connection ends. The start of each
  session is also claimed in the database, so a leader that has lost the lock without noticing
  cannot start a session that another has started.

### 3. Accounts

A bot is an ordinary row of `players`, with a station and a wallet made by the same code as every
new player's, and a row in `bot_players`. Its `auth_type` is `local`, without an email, a password or
a Google identity: it counts as registered, and no sign-in route leads to it.

`bot_players` is the only place that tells a bot from a player. No route reads it, and only the bots
process has metrics about bots.

Names come from word lists, invented words and the habits of players, drawn with the system's
cryptographic random source, and a share keeps the default name of a guest. The generator is public
in this repository, so a name that fits its patterns is a hint. It is no proof, because the patterns
are ordinary.

### 4. The number of bots

A loop runs once a day, and when the bots process starts. It derives everything it decides from the
database, so a restart repeats nothing (`bots/bot-population.ts`).

- **Real daily active players** are the players without a row in `bot_players`, guests included,
  whose `last_seen_at` lies in the last 24 hours. A rolling day is used because a count since
  midnight would call for 50 bots every night.
- **The target** is the number of active bots of which enough play on an average day to fill the
  gap: the gap divided by the share of days on which the profiles play, weighted. Every bot rests on
  two days of each week, drawn per bot and week (`packages/bots/src/play/restDays.ts`), so a gap of 50
  needs 70 active bots. This holds on average: a single day sees about 40 to 60 of them. Factories run
  out of work on a rest day, as they do for a player who stays away. Counting the bots seen today instead would
  create new ones every morning.
- **Growth and retirement** happen in that one run: every missing bot is created and every surplus
  bot retires. A surplus of `surplus_tolerance` bots is left alone, so that a count that moves by
  one or two players leaves no trail of abandoned stations.
- **Replacement.** Every day a share of the bots older than a day retires at random and as many new
  ones start over, so that old and new stations both exist.
- **Retiring** ends the sessions of the account and nothing else. The bot stops connecting, like a
  player who loses interest, and its station stays. A bot in a session is not retired before the
  session ends.

### 5. Leaderboards and contract budgets

Bots appear on the leaderboards like everyone. Leaving them out would reveal them: a station on the
map whose owner is on no leaderboard is a bot.

ADR-0011 sizes a week's contracts from the registered players of the week before.
`population.count_in_contract_budgets` decides whether bots count. It is on: bots deliver to the
contracts, so a budget sized without them would leave less for the real players.

### 6. Disclosure

The owner decided on 2026-12-22 that players get no notice that bots exist, and on 2026-12-23 that
bots answer in character instead of saying that they are bots. So nothing in the game marks a bot.
On 2026-12-30 the owner replaced the role play of the first version: bots write like players of a
game, in short messages, with more questions and more reactions to others.

- **Characters.** At the start of its first session, which is due as soon as the bot exists, the model
  writes how it plays and types, from its play style and a few traits drawn at random
  (`characters` of `gameconfig/bots.json`). The bot keeps it for good. It has no backstory.
- **What a bot writes.** Each look at the chat gets a task drawn in code (`packages/bots/src/chat/turn.ts`):
  react to a fresh message, ask something, or tell something, about a topic drawn from `chat` of
  `gameconfig/bots.json`. A model left alone writes the same kind of message about the same thing. A
  player who waits for an answer comes first.
- **The limit.** Asked whether it is a bot, a bot brushes it off and leaves the question open. It
  never claims to be a human and never denies being a bot or an AI: a story is part of the game, a
  false answer to a sincere question is not. The instructions of the chat model say so, and
  `packages/bots/src/chat/guard.ts` holds back a message that does it anyway.
- **To check before opening the game to players in the EU:** the transparency rules of the EU AI Act
  for systems that talk with people. A bot that does not answer the question may not meet them.

### 7. Observability

Every session, action and call to the model is a row (`bot_sessions`, `bot_actions`,
`bot_ai_calls`), with the full prompt and answer, kept for `ai.log_retention_days`. An operator
console on a port of its own shows them. It is off unless it has a port and a password.

## Consequences

- The world has traffic from its first day, and the operator pays for the calls to the model.
  `ai.max_calls_per_day` bounds them, counted in the database.
- What real players write in the chat is sent to the configured model provider when a bot reads it,
  and is kept in `bot_ai_calls` until the retention ends (`docs/security.md`).
- A new public route or page must not reveal `bot_players`, and a new report about players must say
  whether it counts bots.
- A change that breaks a route breaks the bots too, and the bots process must be released with the
  API: both run the same image.
- Retired bots leave stations behind. Hiding stations without a connection for a month is separate
  work.
- Someone who knows this repository can suspect an account from its name or its hours. Hiding bots
  from such a reader is not a goal.
- The bots start on request only: their Compose service has the profile `bots`.

## Alternatives considered

- **Bots as clients over HTTP.** They would need a way to sign in that exists on the network, and
  they would share the API's rate limits and its trusted proxy settings. It would bring no more
  realism, since injected requests run the same code from the first hook on.
- **Bots that call the services directly.** Faster, but validation, rate limits and the checks of
  the routes would not apply, and each new rule would have to be written twice.
- **Bots inside the API or the worker.** Fewer processes, but a slow model or a fault in a bot would
  share memory, connections and rate-limit counters with the players.
- **A column on `players`.** A flag there would travel with every query of players and would sooner
  or later reach a response. A table that no route reads cannot.
- **Several leaders with the bots shared between them.** Not needed for some tens of bots.
- **Bots left out of the leaderboards.** Fairer to those who compete, but it would reveal them.
