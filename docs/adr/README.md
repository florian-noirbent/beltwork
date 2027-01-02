# Architecture Decision Records

An Architecture Decision Record (ADR) is a short document that records one significant decision:
the context that forced it, what was decided, what follows from it, and which alternatives were
rejected. ADRs explain why the code looks the way it does. The other documents in `docs/` describe
what the code does.

## When to write one

Write an ADR when a change:

- picks between options that are hard to reverse later (data model, simulation model, locking,
  package layout, transport);
- records one of the design decisions listed in section 4 of the [roadmap](../roadmap.md)
  (`D1`, `D2` and so on). That section says for each decision whether the owner has decided it or
  whether the roadmap proceeds with a recommended default. Either way, the decision gets its ADR
  before the first roadmap item that depends on it;
- sets a rule that later pull requests must follow.

Routine changes, bug fixes and refactors that keep the existing design do not need one.

## Status lifecycle

| Status     | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| Proposed   | Open for review. The decision is not yet binding.                              |
| Accepted   | Binding. Code and documents must follow it.                                    |
| Rejected   | Reviewed and not adopted. Kept so the discussion is not repeated.              |
| Superseded | Replaced by a later ADR, named in the "Superseded by" field.                   |
| Deprecated | No longer applies, and nothing replaces it (for example, the feature is gone). |

An accepted ADR is not rewritten to change its decision. A new decision gets a new ADR that
supersedes the old one, and the old one only gains its new status and a "Superseded by" link.
Fixing a typo, a broken link or a factual error about the code is allowed in place.

An accepted ADR may be **amended** in place in two cases only: a later decision extends it without
reversing anything it decided, or the owner answers a question that the record itself left open
(for example a recommended default put to the owner). An amendment adds an `Amended` line with its
date and the sections it touches below the `Date` line, and a dated paragraph that says what
changed and why, so that a reader can tell the first text from the later one. A change that
reverses a decision of the record still needs a new ADR that supersedes it.

## Naming and numbering

- Files are named `NNNN-short-title.md`: a four-digit number, then a lowercase, hyphenated title
  (for example `0003-station-settlement.md`).
- Numbers are assigned in order and never reused, including for rejected records. The roadmap
  reserved some numbers for records it planned (ADR-0003 for station settlement, for example), and
  every one of them now exists.
- The heading of the file is `# ADR-NNNN: Title`.

## How to add one

1. Copy [template.md](template.md) to the next free number.
2. Fill in every section. Name files and functions when you describe current code, and keep what
   exists today apart from what is planned.
3. Add a row to the index below in the same pull request.
4. Open the pull request with status Proposed. Change it to Accepted when the decision is
   approved, before merging.

## Index

| ADR                                                  | Title                                                                                                   | Status   | Roadmap decision                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------- |
| [0001](0001-tick-less-event-simulation.md)           | Tick-less, event-driven simulation with catch-up                                                        | Accepted | D1                                    |
| [0002](0002-package-boundaries.md)                   | Package boundaries, and no `packages/db`                                                                | Accepted | none                                  |
| [0003](0003-station-settlement.md)                   | Station settlement and locking                                                                          | Accepted | D2                                    |
| [0004](0004-quantities-and-data-policy.md)           | Integer quantities and the policy for existing data                                                     | Accepted | D3, D16                               |
| [0005](0005-construction-rules.md)                   | Construction rules, one queue slot and no station level                                                 | Accepted | D5, D4                                |
| [0006](0006-factory-jobs.md)                         | Factory job model                                                                                       | Accepted | none                                  |
| [0007](0007-station-constraints.md)                  | Power, heat, water and storage model                                                                    | Accepted | D6, D7, D17, D34                      |
| [0008](0008-currency-and-ledger.md)                  | Currency and double-entry ledger                                                                        | Accepted | D8                                    |
| [0009](0009-hub-markets.md)                          | Hub markets                                                                                             | Accepted | D9, D10, D11, D13, D19, D20, D21, D22 |
| [0010](0010-mining-reservation.md)                   | The mining haul is reserved at launch                                                                   | Accepted | D15                                   |
| [0011](0011-delivery-contracts.md)                   | Delivery contracts and the Aldrin Cycler                                                                | Accepted | D23 to D32                            |
| [0012](0012-net-worth-leaderboard.md)                | Net worth leaderboard                                                                                   | Accepted | none                                  |
| [0013](0013-market-abuse-guards.md)                  | Market abuse guards and threat model                                                                    | Accepted | none                                  |
| [0014](0014-live-updates-over-server-sent-events.md) | Live updates over Server-Sent Events                                                                    | Accepted | D12                                   |
| [0015](0015-bot-players.md)                          | Bot players                                                                                             | Proposed | none                                  |
| [0016](0016-store-and-vip.md)                        | The store, the VIP subscription and payments                                                            | Accepted | D4, D8                                |
| [0017](0017-one-rig-per-asteroid.md)                 | One rig mines an asteroid at a time                                                                     | Accepted | D15                                   |
| [0018](0018-phone-apps.md)                           | The phone apps are the web client in Capacitor                                                          | Accepted | none                                  |
| [0019](0019-app-store-purchases.md)                  | Purchases through the stores of Apple and Google                                                        | Accepted | none                                  |
| [0020](0020-station-drift.md)                        | A station drifts along a course that it can always finish later                                         | Accepted | none                                  |
| [0021](0021-analytics-in-the-database.md)            | The game records its own analytics in its database                                                      | Accepted | none                                  |
| [0022](0022-one-contract-a-week-and-reputation.md)   | One contract a week, and reputation with Mars and the Moon                                              | Accepted | none                                  |
| [0023](0023-help-crates.md)                          | Players send each other help crates, for belt reputation                                                | Accepted | none                                  |
| [0024](0024-languages-and-prerendered-pages.md)      | One file of texts per language, addresses per language, and public pages prerendered for search engines | Accepted | none                                  |

## Where each design decision is recorded

Section 4 of the [roadmap](../roadmap.md) lists the design decisions `D1` to `D34`. This table
says where the reason for each one is written. Most are in an ADR; the few that only set a content
value or a rule of the config are recorded in the roadmap row and in the config they set.

| Decision                   | Subject                                                                             | Reason recorded in                                                                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1                         | Tick-less simulation with catch-up                                                  | [ADR-0001](0001-tick-less-event-simulation.md)                                                                                                                                                |
| D2                         | Station locking                                                                     | [ADR-0003](0003-station-settlement.md), section 4                                                                                                                                             |
| D3, D16                    | Integer quantities, and the policy for existing data                                | [ADR-0004](0004-quantities-and-data-policy.md)                                                                                                                                                |
| D4, D5                     | One construction queue slot, no station level                                       | [ADR-0005](0005-construction-rules.md)                                                                                                                                                        |
| D6, D7, D17, D34           | Power, heat, water and storage; the power check on a mining launch                  | [ADR-0007](0007-station-constraints.md)                                                                                                                                                       |
| D8                         | Currency and double-entry ledger                                                    | [ADR-0008](0008-currency-and-ledger.md)                                                                                                                                                       |
| D9 to D11, D13, D19 to D22 | NPC hub markets, their geography, trips, guests, prices fixed at commit, Trade Dock | [ADR-0009](0009-hub-markets.md)                                                                                                                                                               |
| D12                        | Real-time transport                                                                 | [ADR-0014](0014-live-updates-over-server-sent-events.md)                                                                                                                                      |
| D14                        | The pre-built core of a new station                                                 | Roadmap row D14 and item `P2-07`; the core is `startup_buildings` of `gameconfig/new-station.json`                                                                                            |
| D15                        | The mining haul is fixed at launch                                                  | [ADR-0010](0010-mining-reservation.md)                                                                                                                                                        |
| D18                        | What the scanner level gives (range only)                                           | Roadmap row D18 and item `P5-03`; the range is the scanner stat that `scan_rules` of `gameconfig/asteroids.json` names                                                                        |
| D23 to D32                 | Delivery contracts, their sizing, the gate and the Aldrin Cycler                    | [ADR-0011](0011-delivery-contracts.md); [ADR-0022](0022-one-contract-a-week-and-reputation.md) changes D25                                                                                    |
| D33                        | Who sets the first content values                                                   | Roadmap row D33, items `P7-12` and `P7-13`, and `gameconfig/README.md`                                                                                                                        |
| none                       | Package boundaries; factory jobs; leaderboard; abuse guards; bot players            | [ADR-0002](0002-package-boundaries.md), [ADR-0006](0006-factory-jobs.md), [ADR-0012](0012-net-worth-leaderboard.md), [ADR-0013](0013-market-abuse-guards.md), [ADR-0015](0015-bot-players.md) |
