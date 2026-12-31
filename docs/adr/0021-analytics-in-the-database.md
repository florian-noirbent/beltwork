# ADR-0021: The game records its own analytics in its database

- **Status:** Accepted
- **Date:** 2026-12-31
- **Roadmap decision:** none
- **Supersedes:** none
- **Superseded by:** none

## Context

The owner wants the usual metrics of a game (daily active players, retention, length and number of
play sessions) and metrics of this one (progress by account age and cohort, the time to each
milestone, where players leave, the market), each by platform and by status: guest, registered, paid
once, subscribed.

The game's own tables answer little of it:

- Nothing stored when a player played, but one row per day (`player_connection_days`), nor on which
  platform, nor their status at the time.
- Deleting a player deletes nearly everything about them. A guest who signs out is deleted at once,
  and one who never comes back within 30 days. Statistics read from these tables would only know the
  players who stayed, and retention would look far better than it is.
- `hub_trades` does not say who traded.

What is not recorded from the first public day is lost. The shared server gives the whole stack 1 GB
of memory, and a dashboard tool runs on it already, outside that limit.

## Decision

1. **The server records, the client sends no events.** Every action goes through the API already. No
   analytics SDK is added to the web client or the apps.
2. **Tables of their own**, `analytics_*`, without foreign keys. They hold a random id per player and
   no name, email or address. When a player is deleted, their figures are captured one last time and
   `analytics_players.player_id` is set to `null`, so nothing leads from the figures to the person.
   Their purchases are copied without the id of the purchase, and payments keep only their day,
   because the exact time would lead to the payment.
3. **Play sessions** are written by the authentication step (`recordPlayerActivity`), at most once in
   50 seconds per player. A pause of more than 30 minutes, or another platform, starts a new session.
   An open page that somebody uses sends `POST /v1/presence` once a minute, because a player who only
   watches sends nothing else. The platform comes from the origin of the app or the user agent, which
   is not stored.
4. **Everything else is copied from the game every hour** (`world.analytics.capture.v1`), and before
   a deletion: milestones from the journal at their exact time, trades, first payments, and the
   progress at the end of each day with play. No game command writes a statistic.
5. **A statistic never breaks the game.** A failure to record is logged and the request goes on. A
   deletion captures inside a savepoint.
6. **The dashboards read views**, in the schema `analytics`, with the definitions of the metrics in
   SQL, so the tool can change without them. Their database user sees that schema only. Every view of
   players has `is_bot`, read from `bot_players`, and every dashboard about players filters it.

A **milestone** is an objective of the first session or a step that opens the contracts
(`gameconfig/objectives.json`), or the first delivery to a contract. A **status** is the highest that
applies: `subscribed` while VIP runs, `paid_once` after any payment that was not refunded (so also
for a subscriber whose VIP ended), `registered`, `guest`. Days are UTC days.

A player **returned** on a day when a session started on it, so play that runs past midnight is no
return. The retention has the status from before each day. The latest status would mislead: only
somebody who came back can have registered later. The views name it `last_status` where they have no
better one.

## Consequences

- Retention and the points where players leave include the guests who are gone.
- `analytics_players` must stay out of routes, like `bot_players`: the views tell who is a bot.
- A later change of a view, or of a column that a view reads, is hand-written SQL in a migration:
  PostgreSQL refuses to drop or retype such a column while the view exists.
- The figures of the current day are up to an hour old, but for sessions, which are live.
- A session has the length between its first and last recorded activity, so a single request lasts 0
  minutes, and a page left open counts for up to 5 minutes after the last input.
- Installs, advertising campaigns and crashes of the apps are not measured. The consoles of the stores
  show installs and crashes. Renewals of VIP are not stored as purchases: the stores and Stripe show
  the revenue.
- A refund after the account was deleted is not in the statistics, and if the capture of a deletion
  fails, the purchases of that player are missing.
- The shares of the milestones by `last_status` favour registered players, for the reason above.
- The privacy policy names the statistics.

## Alternatives considered

- **Firebase Analytics.** It measures installs and campaigns, which we do not need yet. It needs an SDK in
  the web client and the apps, consent in the EU, and declarations in both stores, and it would not
  know the market, the net worth or the bots.
- **A page of our own with the charts.** Every new question would be a change of code. The views leave
  it possible.
- **Reading the game's tables directly.** Nothing to record, but the deleted guests would be missing.
- **Keeping deleted players in the game's tables, marked as deleted.** It would keep personal data that
  the player asked to delete, and every query of the game would have to leave them out.
