# ADR-0022: One contract a week, and reputation with Mars and the Moon

- **Status:** Accepted
- **Date:** 2027-01-01
- **Roadmap decision:** none (it changes D25, and sections 1, 6 and 9 of ADR-0011)
- **Supersedes:** none
- **Superseded by:** none

## Context

Until now each template of `gameconfig/contracts.json` opened a contract every week, so Mars and the
Moon each had one at the same time ([ADR-0011](0011-delivery-contracts.md)). A player had to compare
two contracts, and a rank on a contract's board gave nothing (D25 left the perks for later). The
leaderboard of all players ranked net worth only ([ADR-0012](0012-net-worth-leaderboard.md)), so a
delivery, which turns goods into credits of about the same value, barely moved a rank.

The owner asked for a single contract each week, a reputation with Mars and one with the Moon that
grow with the deliveries, both counted on the main leaderboard, and a reputation bonus at the end
of the week for the top players, whose number depends on how many took part. The owner did not set
how the issuers share the weeks nor the values of the bonus. Those below are defaults.

## Decision

### 1. The templates take turns

A week opens one contract. `templateOfWeek` (`@beltwork/domain`) picks its template: the templates of
every issuer, in the order of the config, take turns by the number of the week since the epoch. With
one template each, Mars and the Moon alternate. The choice depends only on the week, so every caller
of the creation picks the same template (ADR-0011, section 6).

The predecessor of a contract is still the latest contract of its template, which is now two weeks
old. The weekly controller is unchanged.

`base_budget_credits` of each template doubles, so what the contracts pay over two weeks is the same
as before.

A week that is already stored keeps its contracts. The schema still allows several contracts in a
week, and every reader handles them.

### 2. Reputation

Each credit that a contract pays for a delivery gives the player one point of reputation with the
operator of the issuing hub, at the commit, as the contract's progress does. The owner asked that the
reputation and the score match the payout. Points are never lost or spent. A guest earns them like
everyone else.

### 3. The bonus at the end of the week

The best `bonus_top_permille` (a fifth) of a contract's contributors, rounded up and at least one,
get `bonus_permille` (a half) of the points they earned with that contract once more, rounded up.
The places follow the order of the contract's board (ADR-0011, section 9), so equal units never
share a place. The place of a deleted player passes to nobody.

The transaction that creates a week gives the bonus of the week before it, under the cycler lock of
that week. The progress is final there (ADR-0011, section 6), and a week is created once, so the
bonus is given once. `contract_contributions.reputation_bonus` stores it. After an outage of several
weeks the last week that has contracts is the one before the new one, so its bonus is not missed.
Weeks that closed before this decision have no bonus.

### 4. The score

The leaderboard ranks a **score**: the net worth plus `score_per_point` (1) for each point of
reputation with either operator. So a delivery raises the score by its payout twice: once in the
wallet, which the player may spend, and once in the reputation, which stays.

Shared ranks, the order within a rank and the size of the board are those of ADR-0012.

### 5. Storage

`station_net_worth`, the row that the board ranks, also holds `mars_reputation`, `moon_reputation`,
`reputation_score` and the generated column `score`, and the index of the board is on `score`.
The contributions and their bonuses are the source: the recount of the world bootstrap
(ADR-0012, section 6) counts the reputation again from them at the config's `score_per_point`, which
also gave existing players the points of their past deliveries. At first a unit gave one point; migration
`0050` converted the bonuses stored then.

Two writers add points: the delivery commit, which holds the lock of its own station, and the bonus,
which holds no station lock. The bonus locks the rows of `station_net_worth` in ascending station id
(`lockStationNetWorthRowsOfPlayers`) after the cycler lock, and before it writes the contributions.
The settle writes only the net worth columns of the row, so it never overwrites points.

## Consequences

- The config can add a template, for example a second resource of the Moon. Its turns then make the
  weeks of every template rarer, so the budgets must be tuned again.
- A contract's reward reacts to a change in demand after two weeks instead of one.
- The bonus favours players who deliver much. A second account cannot win more of it for its owner
  than the units it delivers, but small accounts that deliver one unit each raise the number of
  contributors and so the number of places. An account needs the Trade Dock level of the gate to
  deliver, which makes this slow. No rule stops it.
- The bonus writes no journal entry. The "While you were away" summary and the boards of past weeks
  show it. A player who opens the game after a week closed and before the next one is created, which
  takes seconds while a worker runs, sees the result without the bonus.
- A change of `score_per_point` reaches the board at the next world bootstrap.

## Alternatives considered

- **One contract that asks for goods of both issuers, or an issuer drawn at random.** The first keeps
  the comparison that the change removes. The second can leave one reputation without a contract for
  weeks.
- **A fixed number of winners.** With few players everyone would win, and with many nearly nobody.
- **A bonus by rank (first, second, third).** It needs a table of values, and the units already
  order the bonus.
- **Ranking net worth and reputation on separate boards.** The owner asked for one.
- **Counting the reputation at each read of the board.** It needs the sum over all contributions of
  every player to find a rank. ADR-0012 dropped the same design for the net worth.
