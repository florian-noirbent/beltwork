# ADR-0013: Market abuse guards and threat model

- **Status:** Proposed
- **Date:** 2026-12-16
- **Roadmap decision:** none. It applies D13 (guest accounts and trading), D20 (no recall), D21 (no
  stock drift), D28 (no limit per player on a contract) and D32 (who counts as active), which the
  owner decided.
- **Supersedes:** none
- **Superseded by:** none

## Context

ADR-0009 builds the hub markets so that most manipulation does not pay: the price of a line is fixed
at commit under the hub lock (D19), the stock counts cargo in transit, a commit cannot be recalled
(D20), a trade is priced over the stock change it causes, rounding is in the hub's favour, and a
round trip loses the spread (ADR-0009, sections 2, 3 and 9). ADR-0011 builds the delivery contracts
on the same commit and adds a weekly controller and a moving Aldrin Cycler. Neither record bounds
three things:

- **How far one line moves a price.** A line is limited only by the freighter's cargo and by the
  stock limits. A freighter of 500 units is a large share of a commodity whose target stock is a few
  thousand.
- **Cornering.** A rich player can buy a commodity until the hub has none. Every other buyer then gets
  `hub_stock_limit` until somebody sells. That is a loss caused by another player, against the cozy
  pillar of the game design document.
- **Request volume.** The quote and commit routes have no rate limit. A script can poll quotes in a
  loop or retry commits as fast as the network allows.

Roadmap item `P7-07` adds the guards for these and records the threat model of the market and of
the contracts: what is prevented, what is only limited, and what is accepted. The owner's decisions
frame it: guests trade like any player (D13), so no guard depends on the kind of account; a hub
stops buying at `max_stock` and stops selling at zero, with no price floor or ceiling and no stock
drift (D21); a trip goes from the station to one hub and back, and buying at one hub to sell at
another takes two trips; a committed trip cannot be recalled (D20).

### What exists today

- `quoteTrip` in `packages/domain/src/hub/trip.ts` prices the lines of one trip against one hub and
  refuses it with `commodity_not_traded`, `hub_stock_limit` or `price_moved`.
- `quoteTrade` (`apps/api/src/application/trade/quote-trade.ts`) serves `POST /v1/hubs/:hubId/quotes`
  without a lock. `commitTradeTripForPlayer` (`commit-trade-trip.ts`) serves `POST /v1/trade/trips`
  to a hub in the lock order of ADR-0009, section 8: station lock and settle, station checks, hub
  lock, pricing, writes. `POST /v1/contracts/quotes` estimates a delivery trip without a lock.
- `apps/api/src/http/rate-limit.ts` limits the routes whose contract declares `429 rate_limited`:
  until this record, the six routes that sign in, create a guest or change credentials, with one
  budget per client IP address.
- Every trip is a row of `trade_trips` with its `trade_trip_lines`. The rows are station-owned: only a
  transaction that holds the station lock writes them, and a trip is never deleted (D20). The index
  `trade_trips_station_launched_idx` covers `(station_id, launched_at, id)`.

## Decision

The guards live where the rule they enforce lives: the caps in the domain pricing, the purchases they
count in a read of the station's own rows, and the request budget at the HTTP edge. Their numbers
are config values of `gameconfig/hubs.json` and environment variables. None of them looks at the
kind of account.

### 1. A cap on one line (`max_trade_ratio`)

One trade line, a sale or a purchase, moves at most `floor(max_trade_ratio * target_stock)` units of
its commodity (`maxLineUnits`). A larger line is refused with `409 trade_size_limit`, and the details
give that largest quantity for each refused line. The cap is a share of the commodity's target stock,
so it scales with each market: a commodity with a deep stock takes larger lines than a scarce one.

Since `spot(S) = P0 * exp(k * (1 - S / S0))`, a line of `q` units moves the spot price by the factor
`spot(S - q) / spot(S) = exp(k * q / S0)`. With `q <= max_trade_ratio * S0`, the largest single line
moves the spot price by at most the factor `exp(elasticity * max_trade_ratio)`, up for a purchase and
down for a sale, wherever the stock stands. A property test in `packages/domain` checks this bound
over random parameters, stocks and ratios.

### 2. A cap on what one player buys (`max_player_buy_ratio`, `buy_window_hours`)

One player buys at most `floor(max_player_buy_ratio * target_stock)` units of one hub commodity
within any `buy_window_hours` hours (`playerBuyCapUnits`). A purchase line that would take the
player's purchases in the window above the cap is refused with `409 player_buy_limit`, and the
details give what the player may still buy in the window (`playerBuyRoomUnits`), which may be zero.
The cap is per hub and per commodity: water bought at one hub does not count at another.

- **The window slides.** A purchase counts while its trip's commit lies after
  `at - buy_window_hours`, where `at` is the instant of the quote or commit (`buyWindowStart`). It
  stops counting exactly one window after its commit. A window that reset at fixed times would let a
  player buy twice the cap around the reset.
- **It is counted from the player's own trip lines.** `TradeTripQueries.purchasedUnitsSince` sums
  the purchase lines of the station's trips to this hub launched in the window, whatever their
  phase, in one indexed query. The trips are station-owned rows, so the commit reads them under the
  station lock it already holds, after the station checks and before the hub lock: no other
  transaction can add a trip to the station meanwhile, and the guard needs no new lock, no new table
  and no migration. The quote reads them without a lock, like everything else it reads.
- **Sales have no such cap.** Filling a hub takes goods that a player mined or made, and a full hub
  that stops buying is what the owner's `max_stock` rule intends. The line cap still applies to
  sales.
- **It slows cornering and does not rule it out.** Nothing refills a hub but sales (D21). A player
  who waits for the window, or several players who act together, can still empty a hub. What the
  cap does is turn emptying a hub at its seed into days of buying at rising prices, which leaves
  time for others to sell there, and it bounds what one account takes per window. Several accounts
  multiply the cap; the guards against account farming are the rate limit on guest creation and the
  cleanup of abandoned guests (`P8-06`). D17 already makes sure that no station depends on a
  purchase to recover.

### 3. No sale for nothing (`zero_proceeds`)

A sale line whose proceeds, once the commission is taken, would be zero credits is refused with
`409 zero_proceeds`, and the details list the refused lines. This happens when a unit is worth less
than one credit at that stock (the proceeds round down to zero), or when the commission, rounded up,
takes the whole of a tiny total. Such a sale would give goods away and push the price down at no cost
in credits, which is a mistake for a player and a free lever for a griefer. The rule has no config
value, so `quoteTrip` applies it with or without guards, and the web estimate reports it too.

### 4. The order of the checks

`quoteTrip` refuses a trip at the first check that fails, and lists every line that fails it:
`trip_mixed_destination`, `commodity_not_traded`, `trade_size_limit`, `player_buy_limit`,
`hub_stock_limit`, `zero_proceeds`, `price_moved`. The two caps come before the stock limits because
they do not depend on the stock. Each cap reports its own largest quantity, so a line cut down to one
cap may still meet the next. The quote route and the commit run the same function with the same
inputs, so a quote refuses exactly what a commit at the same instant and the same stocks would
refuse. `quoteTrip` takes the guards as an argument (`TripGuards`: the rules and the player's
purchases in the window). The web client passes none for its live estimate, because it does not know
the player's purchases, and the quote route then reports the caps.

### 5. Rate limits on the quote and commit routes

Every route contract names its rate-limit budget (`rateLimit`), and a route declares
`429 rate_limited` if and only if it names one. This decision made two budgets (a third, `write`, was added later; see the amendment below):

| Budget  | Routes                                                                             | Size                                                    |
| ------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `auth`  | sign-in, guest creation, credential changes                                        | `AUTH_RATE_LIMIT_MAX` per `AUTH_RATE_LIMIT_WINDOW_MS`   |
| `trade` | `POST /v1/hubs/:hubId/quotes`, `POST /v1/contracts/quotes`, `POST /v1/trade/trips` | `TRADE_RATE_LIMIT_MAX` per `TRADE_RATE_LIMIT_WINDOW_MS` |

The trade budget defaults to 120 requests per minute. The commit route carries both trips to a hub
and delivery trips, so delivery commits are covered, and the delivery quote draws on the same budget
as the hub quote. Each budget is counted per client IP address, apart from the other, in the memory
of the API process, and checked before the session and the input are read. The key is the address
and not the player because the check runs before the session is resolved, as it must for the auth
routes; players behind one address share its budget, which is why the trade budget is far above what
one player clicking through the trip builder needs (the live estimate runs in the browser and sends
no request).

Amended by roadmap item `P8-06` (security pass): a third budget, `write`, now covers every other
route that changes state (the station, production and mining commands, the asteroid scan and the
logout), `WRITE_RATE_LIMIT_MAX` (default 300) per `WRITE_RATE_LIMIT_WINDOW_MS`, so every `POST`,
`PUT`, `PATCH` and `DELETE` of the API names a budget. The two budgets above are unchanged and still
counted apart from it ([`docs/security.md`](../security.md)).

### 6. The threat model

| Threat                                                                       | What the design does                                                                                                                                                                                                                                                                                               | Status    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| Selling ahead of a freighter, or moving the price before it lands            | The price is final at commit (D19, ADR-0009, section 3).                                                                                                                                                                                                                                                           | Prevented |
| Many players aiming at one stale price                                       | The stock moves at commit and counts cargo in transit.                                                                                                                                                                                                                                                             | Prevented |
| Fake pressure from cargo that is later withdrawn                             | A commit cannot be recalled (D20).                                                                                                                                                                                                                                                                                 | Prevented |
| Profit from a round trip, by one account or several                          | A round trip loses the spread, and rounding is in the hub's favour (ADR-0009, section 2).                                                                                                                                                                                                                          | Prevented |
| Splitting a trade to get a better price                                      | Path independence: parts never pay more than the single trade.                                                                                                                                                                                                                                                     | Prevented |
| A sale that gives goods away to push a price down                            | `zero_proceeds` (section 3).                                                                                                                                                                                                                                                                                       | Prevented |
| Moving a price far with one line                                             | `trade_size_limit`: at most the factor `exp(elasticity * max_trade_ratio)` per line (section 1). Several lines on several trips still move it further, each at the price of the curve, limited by freighters and travel time.                                                                                      | Limited   |
| Cornering a commodity                                                        | `player_buy_limit` per player, hub commodity and window (section 2). Several accounts, or patience, still empty a hub; the cornering player pays the highest prices and sells back only at a loss, and an empty hub pays its best price to the first seller.                                                       | Limited   |
| Moving value between two accounts through a hub                              | One account sells, the other buys the goods back. Both trades are on the curve, so the pair loses the spread and the commission, every trade is in the hub's public history (`hub_trades`), and anyone can buy the goods in between. Nothing blocks it.                                                            | Accepted  |
| Many players selling at one hub                                              | This is the game: the price falls there and other hubs become the better destination. At `max_stock` the hub stops buying.                                                                                                                                                                                         | Accepted  |
| Scripts polling quotes or hammering the commit                               | The `trade` rate-limit budget (section 5). The quote binds nobody and the commit prices again under the hub lock, so polling gains information that the hubs feed already gives to everyone.                                                                                                                       | Limited   |
| Guest accounts used to trade                                                 | Guests trade like anyone (D13). No guard depends on the kind of account. Guests are not counted as active for the contract budget (D32).                                                                                                                                                                           | Accepted  |
| A few large stations deliver most of a contract and lead its board           | No limit per player (D28). The demand is sized for all active players and for most of the week, and it grows when a contract is filled early (ADR-0011, sections 4 and 13). No guard is added.                                                                                                                     | Accepted  |
| Registered accounts kept connected only to raise the budget                  | One authenticated request a day counts an account as active (D32). That enlarges the demand and, because the idle accounts deliver nothing, raises the reward up to the top of the price range (`p_max`). Credits are still paid only for goods delivered. The guards are those against account farming (`P8-06`). | Limited   |
| Holding back deliveries, or filling a contract late, to keep the reward high | The unclaimed budget of a week lapses, so it never brings more credits per week; the price range bounds the reward, and any player who delivers anyway takes it (ADR-0011, section 13).                                                                                                                            | Accepted  |
| Changing or predicting the cycler's path                                     | The path is fixed when the week's row is created, follows from the seed and the week, and no player action changes it. Knowing a later path gains nothing: stations do not move, and neither the reward nor the demand depends on the path.                                                                        | Prevented |
| A station near the cycler's path                                             | It saves freighter time and nothing else: the reward per unit and the demand are the same for everyone.                                                                                                                                                                                                            | Accepted  |
| A client that claims a meeting time or a reach it cannot make                | The server computes the meeting time and the reach check at commit (`meetCycler`) and never reads them from the client.                                                                                                                                                                                            | Prevented |

### 7. Config

`gameconfig/hubs.json` holds the caps in one block, `market_guards`, with `max_trade_ratio` and
`max_player_buy_ratio` in `(0, 1]` and `buy_window_hours` a whole number of at least 1. The schema
refuses a ratio that allows less than one unit of any commodity, which would forbid every line or
every purchase of it. The first values, 0.2, 0.5 and 24 hours, are placeholders: the tuning item
`P8-08` sets them from the harness (`P7-06`) and from play. With them, one line moves the spot price
by at most `exp(0.2)`, about 1.22 times, at an elasticity of 1, and one player needs two days to buy
the seed of a commodity, at rising prices.

**Note of 2026-12-16.** The final balance pass (`P8-08`) kept the three values and froze them. The
harness could not tune them, because none of its bots reaches a cap. Two targets of
`packages/domain/test/scenarios/balance.test.ts` now hold them: a full freighter trades one line
of any commodity (the smallest cap is 600 units against a cargo of 500), and one player needs at
least two days to buy as many units as a seed stock holds.

## Consequences

- **The caps are testable without a database.** They are pure functions of the parameters, the stock
  and the purchases, beside the pricing in `packages/domain/src/hub`.
- **No new lock and no migration.** The buy cap reads rows the station lock already covers, with an
  existing index. The lock order of ADR-0003 and ADR-0009, section 8 is unchanged.
- **The quote route reads one more query.** It sums the station's purchases at the hub within the
  window, in the same transaction as its other reads.
- **The live estimate of the web client does not apply the caps.** The quote route reports them, and
  the trip builder offers the largest quantity each refusal allows, as it does for the stock limits,
  and says which cap refused the line.
- **The trade routes answer `429 rate_limited`.** A client that sends more than the trade budget in a
  window waits for it to reset. The auth budget is unaffected.
- **Rules every later change must respect:**
  - no guard may depend on the kind of account (D13);
  - a cap on what players buy reads only the station's own rows, so that it never needs another
    lock;
  - sales get no cap per player while the owner's `max_stock` rule stands;
  - a route that a script could call in a loop to watch or race the market names the `trade`
    budget.
- **Follow-up work:** `P8-08` tunes the three values (it kept them, see the note in section 7). `P8-06` adds the guards against account farming
  that the cornering and the contract budget rely on. The harness (`P7-06`) can report how often the
  caps refuse a line.

## Alternatives considered

**A cap per player on sales too.** It would stop one player from filling a hub to `max_stock`. The
owner's rule is that a full hub stops buying, and filling it takes goods that the player produced, so
a cap would punish production and protect nobody from a loss.

**A fixed window that resets at set times, such as midnight UTC.** Simpler to explain, but a player
could buy the cap just before the reset and again just after it. The sliding window has no such
edge, and the trips already store their commit times.

**A counter table per player and hub commodity.** It would make the check one row read, but it is
state of its own that must be written in step with every commit, cleaned up, and locked. The trip
lines already hold the answer and are covered by the station lock.

**A cap in absolute units, or on credits spent.** A number of units does not fit both a commodity with
a stock of 3,000 and one with a stock of 40,000, and a cap on credits would let a player corner a
cheap commodity. A share of the target stock fits every market and follows a retune of
`target_stock`.

**A cooldown per hub, or a global cap on a hub's sales per hour.** It would make one player's purchase
refuse another player's, which is the loss to avoid.

**A rate limit keyed by player.** Fairer to players who share an address, but the check would have to
resolve the session first, a database read per request before the limit, and the auth routes have no
player to key on. The address key is the existing mechanism, and the trade budget is sized for
shared addresses.

**Different guards for guests.** Ruled out by D13: guests trade like any player.
