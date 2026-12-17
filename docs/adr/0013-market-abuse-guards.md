# ADR-0013: Market abuse guards and threat model

- **Status:** Accepted
- **Date:** 2026-12-16
- **Amended:** 2026-12-17, sections 1, 2, 4, 6 and 7: the owner removed the caps per line and per
  player before accepting the record.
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
on the same commit and adds a weekly controller and a moving Aldrin Cycler. Neither record says
what bounds three things:

- **How far one line moves a price.** A line is limited by the freighter's cargo and by the stock
  limits. A freighter of 500 units is a large share of a commodity whose target stock is a few
  thousand.
- **Cornering.** A rich player can buy a commodity until the hub has none. Every other buyer then gets
  `hub_stock_limit` until somebody sells.
- **Request volume.** The quote and commit routes had no rate limit. A script could poll quotes in a
  loop or retry commits as fast as the network allows.

Roadmap item `P7-07` records the threat model of the market and of the contracts: what is
prevented, what is only limited, and what is accepted. The owner's decisions frame it: guests trade
like any player (D13), so no guard depends on the kind of account; a hub stops buying at
`max_stock` and stops selling at zero, with no price floor or ceiling and no stock drift (D21); a
trip goes from the station to one hub and back, and buying at one hub to sell at another takes two
trips; a committed trip cannot be recalled (D20).

The first version of this record (2026-12-16) added two caps that raised errors of their own: a cap
on one line, `max_trade_ratio` (`409 trade_size_limit`), and a cap on what one player buys of one
hub commodity in a sliding window, `max_player_buy_ratio` and `buy_window_hours`
(`409 player_buy_limit`). In review, the owner removed both (2026-12-17): the limits of the market
must come from the game design, the price curve and the freighters' speed, number and cargo, made
watertight, and not from arbitrary refusals. The line cap never bound at the shipped values (its
smallest value was 600 units against a cargo of 500), and the price curve already makes a buyer pay
for every unit of the move they cause. This text is the amended record; the caps are listed under
the alternatives.

### What exists today

- `quoteTrip` in `packages/domain/src/hub/trip.ts` prices the lines of one trip against one hub and
  refuses it with `trip_mixed_destination`, `commodity_not_traded`, `hub_stock_limit`,
  `zero_proceeds` or `price_moved`.
- `quoteTrade` (`apps/api/src/application/trade/quote-trade.ts`) serves `POST /v1/hubs/:hubId/quotes`
  without a lock. `commitTradeTripForPlayer` (`commit-trade-trip.ts`) serves `POST /v1/trade/trips`
  to a hub in the lock order of ADR-0009, section 8: station lock and settle, station checks, hub
  lock, pricing, writes. `POST /v1/contracts/quotes` estimates a delivery trip without a lock.
- `apps/api/src/http/rate-limit.ts` limits the routes whose contract declares `429 rate_limited`,
  with one budget per client IP address.
- The freighter's cargo (`cargo_units` of the Trade Dock in `gameconfig/buildings.json`), the
  number of freighters (the `max_active_freighters` stat of the Trade Dock level) and their speed
  bound what one station can carry per trip and per hour. `balance.test.ts` holds the target that a
  full freighter moves the spot price of any commodity at its target stock by at most a fifth.

## Decision

The market is bounded by its design: the price curve, the stock limits, and the freighters'
cargo, number and travel time. No guard caps a line or a player beyond them. The guards that remain
are the refusal of a sale that pays nothing, in the domain pricing, and the request budget at the
HTTP edge. None of them looks at the kind of account.

### 1. What bounds a trade

- **The price curve.** Since `spot(S) = P0 * exp(k * (1 - S / S0))`, a line of `q` units moves the
  spot price by the factor `spot(S - q) / spot(S) = exp(k * q / S0)`, up for a purchase and down
  for a sale, and the line is priced over the whole stock change it causes (ADR-0009, section 2).
  Whoever moves a price pays for every step of the move. Splitting a trade does not change the
  price (path independence), and a round trip loses the spread and the commission, so moving a
  price never pays for itself.
- **The stock limits.** A hub stops selling at zero and stops buying at `max_stock`
  (`409 hub_stock_limit`, ADR-0009). These are the only quantity refusals of a hub.
- **The freighter.** One trip carries at most `cargo_units` per leg (500 today,
  `409 cargo_capacity_exceeded`). This bounds one line. The balance target "a full freighter moves
  the spot price of any commodity at its target stock by at most a fifth"
  (`MAX_PRICE_MOVE_PER_FREIGHTER` in `packages/domain/test/scenarios/balance.test.ts`) keeps
  `cargo_units`, `target_stock` and `elasticity` in step: a config change that lets one freighter
  move a price further fails the balance tests in the same pull request.
- **The fleet and travel time.** A station runs as many freighters as its Trade Dock level gives
  (`409 no_free_freighter`), and each is away for a round trip whose length follows the distance to
  the hub. They bound how much one station moves per hour. They are levers of the design: if play
  shows that one station moves a market too fast, the fix is in these values (cargo, freighter
  count, speed, stocks, elasticity), not in a cap that refuses a trade.

### 2. No cap per line or per player

No trade line and no player is capped beyond section 1. In particular, one player may buy as much
of a hub commodity as the stock holds and their freighters carry, whatever they bought before.

- **Cornering is accepted.** Nothing refills a hub but sales (D21), so a rich player, or several
  acting together, can empty a hub of a commodity. The price curve makes them pay for it: the spot
  price at zero stock is `exp(elasticity)` times the price at the target stock, and every unit
  bought on the way pays its step. The empty hub then pays its best price to the first seller, which
  draws goods back. D17 already makes sure that no station depends on a purchase to recover.
- **Sales have no cap either.** Filling a hub takes goods that a player mined or made, and a full
  hub that stops buying is what the owner's `max_stock` rule intends.

### 3. No sale for nothing (`zero_proceeds`)

A sale line whose proceeds, once the commission is taken, would be zero credits is refused with
`409 zero_proceeds`, and the details list the refused lines. This happens when a unit is worth less
than one credit at that stock (the proceeds round down to zero), or when the commission, rounded up,
takes the whole of a tiny total. Such a sale would give goods away and push the price down at no cost
in credits, which is a mistake for a player and a free lever for a griefer. It is not a cap: it
follows from the price and the commission, has no config value, and `quoteTrip` always applies it,
so the web estimate reports it too.

### 4. The order of the checks

`quoteTrip` refuses a trip at the first check that fails, and lists every line that fails it:
`trip_mixed_destination`, `commodity_not_traded`, `hub_stock_limit`, `zero_proceeds`,
`price_moved`. The quote route, the commit and the web client's live estimate run the same function
on the same kind of input, so a quote refuses exactly what a commit at the same instant and the
same stocks would refuse, and the estimate in the browser refuses what the quote route would at the
stocks it last read.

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
| Moving a price far with one line                                             | One line is at most one freighter's cargo, and the balance target keeps one full freighter's move of a spot price at a target stock within a fifth (section 1). Several trips move it further, each at the price of the curve, limited by freighters and travel time.                                              | Limited   |
| Cornering a commodity                                                        | Nothing blocks it (section 2). The cornering player pays the curve for every unit, up to `exp(elasticity)` times the seed price at zero stock, sells back only at a loss, and the empty hub pays its best price to the first seller. No station depends on a purchase to recover (D17).                            | Accepted  |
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

No config block of its own. The values that bound the market are those of section 1: `target_stock`,
`max_stock`, `elasticity` and `spread` in `gameconfig/hubs.json`, and the freighter's `cargo_units`
and speed and the `max_active_freighters` stat of the Trade Dock in `gameconfig/buildings.json`. The
balance target of section 1 ties them together. The `market_guards` block of the first version
(`max_trade_ratio` 0.2, `max_player_buy_ratio` 0.5, `buy_window_hours` 24) is gone, and the
config schema refuses it as an unknown key.

## Consequences

- **A trade is refused only by the rules of the market.** The quote, the commit and the live
  estimate refuse the same things, and the trip builder needs no message for a cap the player
  cannot see coming.
- **The design carries the limits.** A change to cargo, freighter count, speed, stocks or elasticity
  is a change to how fast one player can move a market. `balance.test.ts` checks the bound of one
  freighter; the economy harness (`P7-06`) shows the rest over a run.
- **No read of the player's purchases.** The quote and the commit read no trip history to price a
  trip, and the lock order of ADR-0003 and ADR-0009, section 8 is unchanged.
- **The trade routes answer `429 rate_limited`.** A client that sends more than the trade budget in a
  window waits for it to reset. The auth budget is unaffected.
- **Rules every later change must respect:**
  - no guard may depend on the kind of account (D13);
  - a limit on trading comes from the design values of section 1, not from a cap that refuses a
    trade the market could take; a new cap needs a new decision of the owner;
  - a route that a script could call in a loop to watch or race the market names the `trade`
    budget.
- **Follow-up work:** `P8-06` adds the guards against account farming. If play shows cornering or
  one station moving a market too fast, the answer is a retune of the values of section 1.

## Alternatives considered

**A cap on one line (`max_trade_ratio`, `409 trade_size_limit`).** The first version of this record.
Each line moved at most `floor(max_trade_ratio * target_stock)` units, so one line moved the spot
price by at most `exp(elasticity * max_trade_ratio)`. Removed by the owner: at 0.2 its smallest value
was 600 units, above the cargo of 500, so it never refused a line; and splitting a trade gives the
same total move at the same price, so the cap only paced what the cargo already paces. The bound it
gave is now the balance target on one freighter.

**A cap on what one player buys per window (`max_player_buy_ratio`, `buy_window_hours`,
`409 player_buy_limit`).** The first version of this record: half a seed stock per player, hub
commodity and sliding 24 hours, counted from the player's own trip lines. Removed by the owner: it
refused a trade the market could take, for a reason the player cannot see from the prices; the
curve already charges the buyer for every unit of the move; and several accounts or patience got
around it anyway. Cornering is accepted (section 2), and the levers against it are the design
values.

**A cap per player on sales.** It would stop one player from filling a hub to `max_stock`. The
owner's rule is that a full hub stops buying, and filling it takes goods that the player produced, so
a cap would punish production and protect nobody from a loss.

**A cooldown per hub, or a global cap on a hub's sales per hour.** It would make one player's purchase
refuse another player's, which is the loss to avoid.

**A rate limit keyed by player.** Fairer to players who share an address, but the check would have to
resolve the session first, a database read per request before the limit, and the auth routes have no
player to key on. The address key is the existing mechanism, and the trade budget is sized for
shared addresses.

**Different guards for guests.** Ruled out by D13: guests trade like any player.
