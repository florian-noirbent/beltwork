# ADR-0011: Delivery contracts and the Aldrin Cycler

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (a target ratio of sinks to faucets becomes optional config, sections 3
  and 10), 2026-12-16 (the values of the balancing pass `P7-12`: the note at the end of section 3),
  2027-01-01 ([ADR-0022](0022-one-contract-a-week-and-reputation.md): the templates take turns, so a
  week opens one contract and a predecessor is as many weeks old as there are templates; a rank on a
  contract's board gives a reputation bonus. Where this record says that each template opens a
  contract every week, or that a rank gives nothing, ADR-0022 holds)
- **Roadmap decision:** D23 (source of credits and sink of goods), D24 (who can fill a contract),
  D25 (contract leaderboard and perks), D26 (how a delivery is made and counted), D27 (size and
  reward of a contract), D28 (limit per player), D29 (demand left at the end of the week), D30 (when
  a station can deliver), D31 (the Aldrin Cycler) and D32 (who counts as a daily active player)
- **Supersedes:** none
- **Superseded by:** none

## Context

The hub markets of [ADR-0009](0009-hub-markets.md) add no goods to the game and remove none, and
what they can pay out is bounded. Something else must bring credits in and take finished goods out,
or the economy stops once the hubs are full. On 2026-12-14 the owner decided that weekly delivery
contracts from Mars and the Moon are both. This record states the resulting design in full, so that
the contract config (`P6-14`), the domain rules (`P6-15`), the contract state (`P6-16`), the
delivery trips (`P6-17`), the routes (`P6-18`), the pages (`P7-10`, `P7-11`) and the harness
(`P7-06`) can be checked against one text. It is the record of the roadmap's section 12, "Delivery
contracts design".

The words are used as follows. A **contract** is one request by one hub for one resource during one
week. The **issuer** is the operator of that hub (Mars or the Moon). A **template** is a pair of
issuing hub and resource that opens one contract every week. A **contract week** is one week with
its contracts. The **cycler** is the Aldrin Cycler that collects the deliveries of one contract
week. A **delivery** is a line of a trip to the cycler that carries goods for one contract. A
**contribution** is the total one player has delivered to one contract.

### What exists today

Nothing of the contracts is built, and neither is the currency (ADR-0008) or the hub market
(ADR-0009). The facts this design builds on:

- `gameconfig/resources.json` tags two resources `advanced_component`: `rig_kits` and
  `station_parts`, the outputs of the assembler's advanced blueprints. Their `base_value_credits`
  were 24 and 30 when this ADR was written, and are 2,400 and 3,000 since `P6-10a`.
- `gameconfig/map.json` sets `world_bounds` to a rectangle from (0, 0) to (10000, 10000).
- `travelDurationMs` in `packages/domain/src/mining/durations.ts` turns a distance and a speed per
  minute into whole milliseconds, rounded up.
- The asteroid generator in `apps/api/src/map/asteroid-spawn.ts` takes its randomness as an argument
  (`random01`, `Math.random` by default). `P6-15` adds a seeded random source to the domain
  (`seededRandom01`), which the cycler's path uses, and `P5-04` moves the generator onto it.
- A player has an `auth_type` of `guest`, `local` or `google` (`players` in
  `apps/api/src/db/schema.ts`). `players` has no last connection date. Each session has a
  `last_seen_at`, which `resolveAuth` (`apps/api/src/services/auth.service.ts`) sets on every
  authenticated request through `touchSessionLastSeen`, without a throttle. Nothing reads it.
- The event processor has station-scoped events only. `P1-04` adds world-scoped events.

### What the owner decided

The owner decided the design on 2026-12-14, in three answers. The first, in these words:

> ok, Mars and Moon deliveries will be both item sink and money faucet,
>
> - these deliveries will be advanced materials requested weekly.
> - contract are publicly shared by all players. everyone can contribute until the demand is
>   reached.
> - we'll have participation leaderboard on the contracts, top contributors will get perks beyond
>   the MVP

The second, after the roadmap proposed a fixed reward, a demand sized by the players of the last
week and a cap per player:

> it should be a large demand balanced to take most of the week to complete, balanced automatically
> based on the previous (identical) demand:
>
> - a partial contract reduce amount and increase value next time
> - a fulfilled contract increase amount and reduce price
> - current daily active users should multiply the base value
>
> keep just a leaderboard for MVP, new player should focus on station upgrade, planetary contract
> is late game.

The third, answering five questions of the roadmap (a contract filled in the last 15 percent of the
week is repeated unchanged; a price range; who counts as active; credit costs on buildings; paid on
arrival):

> - count DAU properly using last connection date
> - credits are for trading, not a buildings cost
> - fluctuate prices between 0,5 and 2
> - 1 3 ok
>
> The resources are sent to a Aldrin Cycler crossing the map over the week on a random linear
> trajectory crossing opposite sides.

What the owner decided and what this record adds as a recommended default of the roadmap:

| Topic                    | Decided by the owner                                                                                                                                                                                                                                                                   | Recommended default of the roadmap                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What a contract is (D23) | Mars and the Moon ask weekly for advanced materials; contracts are the item sink and the money faucet.                                                                                                                                                                                 | "Advanced materials" are the resources tagged `advanced_component`; the week is the ISO week in UTC.                                                                           |
| Who fills it (D24, D28)  | Public, shared by all players, anyone contributes until the demand is reached; no limit per player.                                                                                                                                                                                    | None.                                                                                                                                                                          |
| Leaderboard (D25)        | A participation leaderboard in the MVP; perks for top contributors beyond it.                                                                                                                                                                                                          | Rank by units delivered, then by who reached the total first.                                                                                                                  |
| Size and reward (D27)    | Large, most of the week; balanced from the previous identical contract; the rules for partial and filled contracts; daily active users multiply the base value; the reward stays between 0.5 and 2 times the base value; a contract filled in the last 15 percent of the week repeats. | The players multiply a budget in credits; the step bound of 1.25 per week; `base_budget_credits`; the exact formulas.                                                          |
| Demand left over (D29)   | Implied by the rule for a partial contract.                                                                                                                                                                                                                                            | It lapses, and nobody is penalised.                                                                                                                                            |
| Late game (D30)          | Contracts are late game; a new player focuses on upgrading the station.                                                                                                                                                                                                                | A delivery needs Trade Dock level 3; the web client hides contracts below it.                                                                                                  |
| The cycler (D26, D31)    | Goods go to an Aldrin Cycler that crosses the map over the week on a random straight path between opposite sides.                                                                                                                                                                      | One cycler per week for both issuers; counted at commit and paid on meeting; a trip that cannot meet it in time is refused; a trip goes to a hub or to the cycler, never both. |
| Active players (D32)     | Count every registered player from the last connection date, also below the gate.                                                                                                                                                                                                      | A connection is any authenticated request; guests are not counted; one row per player and day.                                                                                 |

The roadmap reads three of the owner's phrases one way where another is possible: "keep just a
leaderboard" as no cap, tier or threshold; "multiply the base value" as a budget in credits, so that
the amount grows with the players and the reward per unit does not; "daily active users" as
registered players only.

**Open questions for the owner** (roadmap section 4, contract questions). The design proceeds with
the recommendation of each until it is answered.

1. **Paid on arrival.** Asked twice and not answered. A reward reaches the wallet when the freighter
   meets the cycler, like sale proceeds at a hub (ADR-0009). Recommended: keep it.
2. **Guests are not counted as daily active users.** Recommended: keep them out of the count.
3. **What a connection is.** Recommended: any authenticated request.
4. **One cycler for both issuers.** Recommended: one cycler.
5. **A trip goes to a hub or to the cycler, never to both.** Recommended: keep the two apart.
6. **A delivery must reach the cycler before it leaves the map.** Recommended: refuse a trip that
   cannot.
7. **The middle of the map is closer to the path on average.** Recommended: accept it, and let
   `P7-06` report the trip time by station position.

## Decision

### 1. What a contract is

Contracts are the renewable source of credits and the place where goods leave the game (D23): the
issuer pays a reward for every unit delivered, and the delivered goods enter no stock. A contract is
public and shared by all players (D24): it is one row with one demand and one progress number, and
everyone can contribute until the demand is reached. A player may deliver any quantity up to the
demand that is left: there is no limit per player (D28). A contract is large: it is sized so that all
players together need most of the week to fill it (D27). It is late-game content (D30). The goods
are flown to the Aldrin Cycler of the week (D26, D31), not to the issuing hub.

A contract row stores its contract week (which gives `opens_at` and `closes_at`), the issuing hub,
the resource, `reward_per_unit`, `demand_units`, the `budget_credits` and the `active_player_days`
it was sized from, `committed_units` (the progress) and `filled_at`. The reward and the demand are
fixed when the row is created and never change during the week, so neither a config change nor
anything the players do alters a running contract. Only `committed_units` and `filled_at` change.

### 2. Weeks and the Aldrin Cycler (D31)

**The week.** A week is the ISO week in UTC. It opens on Monday at 00:00:00 UTC and closes at the
same instant seven days later, so `closes_at = opens_at + 7 days` and one week's `closes_at` is the
next week's `opens_at`. The interval is half-open: a week is open at `t` when
`opens_at <= t < closes_at`. UTC has no daylight saving time, so every week lasts 604,800,000 ms.
`weekOf(instant)` is a pure domain function. Each week has one row in `contract_weeks`, with
`opens_at` (unique), `closes_at` and the path of its cycler.

**One cycler per week.** Each contract week has exactly one cycler, and it collects the deliveries
for the contracts of both issuers. This is what "a cycler" says: one freighter can carry deliveries
for a contract of Mars and one of the Moon, the map shows one path, and the week has one row to lock
(section 11). Mars and the Moon stay the issuers: a contract carries the name of its hub, and that
hub's contract account pays the reward.

**The path.** The map is the rectangle `world_bounds` of `map.json`. The path is drawn when the
contract week is created (section 6):

```text
rng       = seeded random source from (cycler.seed, opens_at)
direction = west to east, east to west, south to north or north to south (1/4 each)
m         = edge_margin_permille / 1000
A         = the point of the entry side at the fraction m + rng() * (1 - 2 * m) of its length
B         = the point of the opposite side at the fraction m + rng() * (1 - 2 * m) of its length
```

The random source is the seeded one of the domain (`seededRandom01`, added by `P6-15`), seeded
with `"<cycler.seed>:<opens_at>"`, and it is called in a fixed order: direction, then `A`, then `B`.
A fraction is measured along the side from its end with the lower coordinate. `A` is the entry point
and `B` the exit point. Both are stored on the week's row (`entry_x`, `entry_y`, `exit_x`, `exit_y`)
and never change. The path depends only on the config and on `opens_at`, so it is the same whoever
creates the week and whenever, and a test can name the path of any week. Everything after the
creation reads the stored points, so a later change of the map, of the margin or of the seed does
not move a cycler that is under way. The margin keeps the path away from the corners, where it would
run along an edge.

**The position.** The cycler moves on the straight line from `A` to `B` at constant speed:

```text
T    = closes_at - opens_at          (604,800,000 ms)
u    = (B - A) / T                   (the velocity, a constant vector, in units per ms)
p(t) = A + u * (t - opens_at)        for opens_at <= t < closes_at
```

`p(t)` is a closed form of the time. Only `A` and `B` are stored, and nothing ever moves the cycler:
there is no tick, no event and no write. Every reader (the map, the contracts page, a quote, a
commit) computes `p(t)` from the week's row and the clock with one domain function,
`cyclerPosition`, and the browser computes it with the same function between two polls. At
`opens_at` the cycler is at `A`, on the edge of the map. At `closes_at` it is at `B` and gone, and
the cycler of the next week enters at its own `A`. The two are different vessels.

**The speed.** The speed is the length of the path divided by the week, and is not configured. A
path between opposite sides is at least as long as the map is wide. With the current map a path is
between 10,000 and about 12,806 units long, and the cycler moves at 0.99 to 1.27 units per minute. A
freighter moves at the speed of its Trade Dock, of the order of the 300 units per minute of a rig, so
it is some hundreds of times faster. `P6-14` checks in the config that every freighter is faster than
the fastest possible cycler, which is what makes a meeting always exist (section 7).

**What it changes in play.** A delivery trip is as long as the way to the cycler. A station near the
week's path has a short trip on the days the cycler passes it, and a station far from the path has a
long trip all week. With the current map and a freighter of 300 units per minute, the outbound leg
lies between a few seconds and about 47 minutes, the time a freighter needs for the diagonal of the
map. So the day of a delivery is a choice: wait until the cycler is near and keep the freighter free
for the hubs meanwhile, or deliver now, before others take the demand. The reward per unit is the
same for every station and every day. Only the freighter's time differs. The path is drawn anew
every week, each direction as likely as the others, so over the weeks no side of the map is
favoured. The centre is: a station there is on average nearer to a path between opposite sides than
a station in a corner (open question 7).

### 3. Config

`gameconfig/contracts.json` (`P6-14`) lists the templates of each issuing hub (a hub of
`hubs.json`) and holds the values of the controller and of the cycler. A template is identified by
its hub and its `resource_id`, and it opens one contract every week, so each week's contract has
exactly one predecessor: the latest earlier contract of the same template (the owner's "previous
(identical) demand"). The resource must carry the tag `advanced_component`. A hub does not have to
trade a resource on its market to request it.

| Value                         | Where    | First value         | Meaning                                                                                       |
| ----------------------------- | -------- | ------------------- | --------------------------------------------------------------------------------------------- |
| `base_budget_credits`         | template | set by `P6-14`      | The credits one contract can pay per daily active player (the roadmap's "base value").        |
| `seed_price_credits`          | template | the reference value | The reward per unit of the template's first contract. It lies in the price range.             |
| `min_price_permille`          | file     | 500                 | The lowest reward, in thousandths of the reference value. Decided by the owner.               |
| `max_price_permille`          | file     | 2000                | The highest reward, in thousandths of the reference value. Decided by the owner.              |
| `target_fill_permille`        | file     | 850                 | The part of the week after which a contract should be full. The band is decided by the owner. |
| `max_step_permille`           | file     | 1250                | The largest factor by which the reward rises in one week. It falls by at most the reciprocal. |
| `min_daily_active_players`    | file     | 1                   | The floor under the player count, so that an empty world still gets a contract.               |
| `min_trade_dock_level`        | file     | 3                   | The Trade Dock level from which a station may deliver (section 12).                           |
| `cycler.seed`                 | file     | a fixed string      | With `opens_at`, it gives the path of a week (section 2).                                     |
| `cycler.edge_margin_permille` | file     | 100                 | The part at each end of a map side where the cycler neither enters nor leaves.                |
| `sink_faucet_target`          | file     | absent (no target)  | Optional range of the weekly ratio of sinks to faucets, for the harness (section 10).         |

The **reference value** of a template is the `base_value_credits` of its resource after the
rescaling of `P6-10a`: 3,000 credits for `station_parts` and 2,400 for `rig_kits`. The price range
in credits is

```text
p_min = ceil(reference * min_price_permille / 1000)
p_max = floor(reference * max_price_permille / 1000)
```

1,500 to 6,000 credits for `station_parts` and 1,200 to 4,800 for `rig_kits`. The cycler has no
speed and no path length in the config. The map stays in `map.json`. The first values other than the
owner's are working values: the balancing pass (`P7-12`) and the final balance pass (`P8-08`) may
replace them.

**Note of 2026-12-16 on the values.** The balancing pass (`P7-12`) replaced the working values and
changed no rule. The reference values are 9,000 credits for `station_parts` and 7,200 for
`rig_kits`, so the price ranges are 4,500 to 18,000 and 3,600 to 14,400 credits. The base budgets
are 4,500,000 and 3,600,000 credits per daily active player, `min_trade_dock_level` is 5, and
`sink_faucet_target` is set to 400 to 1000 permille. The table above and the worked examples of
sections 14 to 18 keep the values at the date of this record: read their prices as three times
lower than today's, and the Trade Dock at level 3 of section 14 as a dock at the gate. The reasons
are in `gameconfig/README.md`.

**Note of 2026-12-24 on the budgets.** The economy harness plays the bots of the live game since
this date, and the owner chose to lower the base budgets to what they deliver: 2,300,000 credits
for `station_parts` and 2,700,000 for `rig_kits` (`gameconfig/README.md`, "Final balance pass").

**Note of 2026-12-16 on the final values.** The final balance pass (`P8-08`) changed the base
budgets to 5,000,000 credits for `station_parts` and 3,100,000 for `rig_kits`, the same sum, so
that the bots of the harness are paid the same multiple of the reference value for both. It kept
every other value of this record and changed no rule. What the harness measures on these values,
among it that the reward does not settle inside its range and that a group that holds back is
paid more per unit, is in `gameconfig/README.md` ("Final balance pass"), with the questions it
leaves to the owner.

**Note of 2026-12-22 on the target.** The owner lowered `target_fill_permille` from 850 to 700, so a
contract filled in the last 30 percent of the week is on target, accepted that a group that holds back
is paid more per unit, kept the gate, and removed `sink_faucet_target`. No rule of this record
changes; its examples keep the values at their date.

### 4. Daily active players (D32)

The owner decided that the count is taken from each player's last connection date and that every
registered player counts, also one whose station is below the gate of section 12.

**A connection** is an authenticated request: any request that carries a valid session of the
player, a read as much as a command. What the worker does for a player who is away is not a
connection. The time of a connection is the injected clock's time for that request. A player is
active on a UTC day when they connected on that day.

Two things record it (`P6-16`):

- `players.last_seen_at` is the last connection date. The authentication step sets it to the
  request's time when the stored value is older than `last_seen_throttle_seconds`
  (an API setting, 300) or lies in an earlier UTC day. It writes it with `greatest`, so the column
  never moves back, and at most once every five minutes per player within a day.
- `player_connection_days` holds one row per player and UTC day, unique on both. The same step
  inserts the row of the request's day, with `INSERT ... ON CONFLICT DO NOTHING`, when `last_seen_at`
  shows that this is the player's first connection of that day. So a row for a player and a day
  exists exactly when the player's last connection date lay in that day at some moment.

Both writes are one statement of their own, before the request's transaction starts, and for guests
too.

**Why one timestamp is not enough.** The last connection date is one instant per player, and each
connection overwrites it. On the Monday on which a contract is sized, a player who connected on every
day of the week before and a player who connected only on Sunday have the same `last_seen_at`. A
count of the players whose `last_seen_at` falls in a given past day would count each player once, for
their latest day only, and its result would depend on when it runs. A snapshot of the dates taken
once a day has the same fault in a smaller form: it is right only when it runs at 00:00 UTC exactly,
which makes it a tick, and a day whose snapshot ran late or not at all cannot be recovered. A row per
player and day is written at the moment of the connection and never changes, so the seven days
before `opens_at` are complete when the contract is created, and the count does not depend on who
creates the contract or when.

**The count.** `counted_player_days` is the number of connection-day rows of registered players
(an `auth_type` other than `guest` at the time of counting) over the seven UTC days before
`opens_at`. Divided by seven it is the average number of daily active players of the week before.

**Guests are not counted** (open question 2). A guest delivers like anyone (D13), but a guest account
costs one click and every counted player adds `base_budget_credits` to what the week can pay, so
counting guests would let anyone raise the budget for free. The connections of a guest are recorded
like any other, and a guest who registers is counted with all their recorded days from then on.

### 5. Size and reward: the weekly controller (D27)

**Budget.** A contract has a budget in credits, and the budget is what scales with the players:

```text
active_player_days = max(counted_player_days, 7 * min_daily_active_players)
budget_credits     = floor(base_budget_credits * active_player_days / 7)
```

So the budget is the base value times the average number of daily active players, as the owner
asked.

**Reward per unit.** The controller carries one number from week to week, the reward per unit `p`.
The first contract of a template takes `p = seed_price_credits`. Every later contract reads its
predecessor: its reward `p0`, its demand `D0`, its progress `C0` and, when it was filled, the time it
took, `e = filled_at - opens_at` in milliseconds. With `week = 604,800,000`:

```text
target = target_fill_permille * week / 1000              (514,080,000 ms, 85 percent of the week)

filled (C0 = D0), e >= target:   raw = p0                              on target, no change
filled (C0 = D0), e <  target:   raw = floor(p0 * e / target)          filled early, pay less
partial (0 < C0 < D0):           raw = ceil(p0 * D0 / C0)              not filled, pay more
nothing delivered (C0 = 0):      raw = step_high                       pay as much more as allowed

step_low  = ceil(p0 * 1000 / max_step_permille)          (p0 / 1.25)
step_high = floor(p0 * max_step_permille / 1000)         (p0 * 1.25)
p         = min(p_max, max(p_min, min(step_high, max(step_low, raw))))
```

**Amount.** The demand is what the budget buys at that reward:

```text
reward_per_unit = p
demand_units    = floor(budget_credits / p)
```

Both are stored in the row and fixed for the week. A filled contract pays `demand_units * p`, which
is at most `budget_credits` and less than `p` credits below it. `P6-14` checks that every
`base_budget_credits` is at least `p_max`, so the demand is at least one unit.

**What the rule does.** The reward and the amount move in opposite directions, because their product
is the budget. For a week with as many active players as the week before:

- A partly filled contract is followed by `p = p0 * D0 / C0` and so by a demand of about `C0`, the
  amount the players did deliver, at a higher reward. This is the owner's first rule.
- A contract filled early is followed by `p = p0 * e / target` and so by a demand of about
  `D0 * target / e`, the amount that would have taken 85 percent of the week at the pace the players
  showed. The earlier it was filled, the larger the step. This is the owner's second rule.
- A contract filled in the last 15 percent of the week is on target and repeats unchanged, as the
  owner accepted. Without a result that counts as right, the reward would change every week for
  ever.
- No step changes the reward by more than a factor of 1.25, up or down, so the amount changes by at
  most the same factor. The two bounds are reciprocal, so a rise followed by a fall returns to the
  same reward, within one credit of rounding.
- The rounding always moves: `ceil` for a rise and `floor` for a fall, so a contract that missed the
  target changes the reward by at least one credit. `P6-10a` makes every reference value at least
  100 credits, so every reward is at least 50 and a step of 25 percent at least 10.
- When the number of active players changes, the budget changes with it and the reward does not:
  the demand grows or shrinks in proportion, at the same reward. The step bound applies to the
  reward only, and the demand follows the players without a bound, as the owner asked.
- The rule stops at the limits of the price range. For one number of players the amount lies between
  `budget / p_max` and `budget / p_min`, a factor of 4 with the owner's range. At `p_min` a contract
  that is still filled early is not enlarged, and at `p_max` one that is still not filled is not
  reduced. There "most of the week" is not reached: the template's `base_budget_credits` is wrong,
  and the final balance pass corrects it (`P8-08`).

**Why it settles.** Write `S(p)` for the units the active players would deliver in a week at reward
`p` if the demand had no end. A contract is on target when `demand_units` lies between `0.85 * S(p)`
and `S(p)`, that is when `p * S(p)` lies between the budget and the budget divided by 0.85. `p * S(p)`
rises with `p`, because a higher reward never makes players deliver less, so the rewards on target
form one interval. Below it the contract is not filled and the reward rises, above it the contract is
filled early and the reward falls, and inside it nothing changes. A step aims at the near edge of
the interval. It lands inside whenever the players' supply changes by less than 17 percent for that
step, and otherwise it overshoots by less than it missed, as long as the supply grows less than in
proportion to the reward. That is the expected case: what a station can assemble in a week is bounded
by its factories and its mining, whatever the reward. If the supply reacts more strongly, the reward
can swing around the interval, and the step bound keeps the swing within a factor of 1.25 per week.
Rewards and demands are whole numbers, so the interval must also hold a whole reward and a whole
demand. `P6-15` found that it may hold neither when the target band is much narrower than 15 percent
of the week or when a contract asks for only a few units, and that the reward then swings as well.
`P6-14` therefore keeps `target_fill_permille` at 900 or below and makes the smallest budget buy at
least `ceil(1000 / (1000 - target_fill_permille))` units at `p_max`, 7 with the first values.

Both the budget and `S(p)` grow with the number of players, so the interval does not move when the
world grows, as long as the new players deliver like the old ones. At first they do not: a new
station is below the gate and is counted, so a wave of new players enlarges the demand, the older
stations do not fill it, and the reward rises by the step bound per week until they do or it reaches
`p_max`. It comes down the same way once the new stations deliver. The reward cannot drift: it stays
in `[p_min, p_max]`. The cycler adds one effect the rule does not see: in a week whose path runs far
from most stations the trips are longer and a contract fills somewhat later. A trip costs minutes
against a week, so the effect is small, and the fill time it shifts is the very number the rule
corrects. The harness (`P7-06`) runs the rule for several weeks, with a new path every week, and
asserts the bounds and the settling.

### 6. Creation without a tick

One function, `ensureContractWeek(week)`, creates a contract week when it does not exist yet: the
week's row with the path of its cycler, and one contract for every template of every issuing hub. It
runs in a transaction of its own that holds no station lock and no hub lock:

1. It reads the latest contract week that opened before this one, the predecessor week, and locks
   its row with the cycler lock (section 11).
2. It inserts the row of the new week with its path, with `ON CONFLICT DO NOTHING` on the unique
   `opens_at`. If no row was inserted, another caller has created the week, and it stops.
3. For each template it reads the predecessor contract (the latest contract of the same hub and
   resource in an earlier week), counts the active player days of the seven days before `opens_at`,
   computes the reward and the demand as in section 5, and inserts the contract. A template with no
   predecessor starts from its seed.

The lock of step 1 is the one every delivery to the predecessor week takes, so the progress that
step 3 reads is final (section 8). The first week of a world has no predecessor: step 1 locks
nothing, and the unique index decides between two callers. Three callers use the function:

- The world bootstrap, for the week that contains the current time, so a new world starts with a
  cycler and with contracts at their seed reward.
- One world-scoped event, `contracts.week.open.v1`, due at the next week boundary. Its handler
  ensures the week of the clock's current time and moves its own row to that week's `closes_at`. It
  is claimed directly, with no station, and its handler locks contract week rows and never a station
  or a hub (ADR-0003, section 5). It has a fixed idempotency key, so the world has one such row.
- The read routes that show the current week (the contract routes of `P6-18` and the map route of
  `P7-11`), when the current week has no row. They read without a lock first, and only when the
  week's row is missing do they call the function, before anything else.

The event exists so that a week opens on time. It is not needed for correctness, and the result does
not depend on the caller: the path follows from the config and `opens_at`, the predecessor is final
once its week is over, and the connection days counted are in the past. A week created late has the
same path, rewards and demands as one created at the boundary, and its cycler is where it would have
been, because `p(t)` does not depend on when the row was written. There are two small exceptions: a
guest who registered in between is then counted, and a connection in the last instant of Sunday whose
row is committed after a creation that ran at the boundary is missed. A week in which no caller ran
has no row, no cycler and no contracts, and nobody loses anything by it. The next contract of a
template then reads the latest one that exists, however old it is.

### 7. A delivery is a trip to the cycler (D26)

A delivery trip is a freighter trip (ADR-0009, section 5) whose destination is the cycler of the
current week instead of a hub. It needs a free freighter like any trip. It carries only delivery
lines: each names a contract of the current week and a quantity, for contracts of either issuer. A
resource appears at most once, and the lines together fit in the freighter's `cargo_units`. A
delivery trip has no sale line and no purchase line, and a trip to a hub has no delivery line: a
request that mixes them is refused with `trip_mixed_destination` (open question 5). A trip has one
destination, and its commit takes one shared lock (section 11). The return leg is empty.

**Meeting the cycler.** The freighter leaves the station `S` at the commit time `t0` and flies in a
straight line, at its speed `v`, to the point where it meets the cycler. The cycler moves on with the
velocity `u` while the freighter is on its way. Write `c = p(t0) - S`, the vector from the station to
the cycler at commit, with all speeds in units per millisecond. After `tau` milliseconds the cycler
is at `S + c + u * tau`, and the freighter can be anywhere within `v * tau` of `S`. They meet when

```text
|c + u * tau| = v * tau
```

Squaring both sides gives `|c|^2 + 2 * (c . u) * tau + |u|^2 * tau^2 = v^2 * tau^2`, that is

```text
a * tau^2 - 2 * b * tau - d = 0      with   a = v^2 - |u|^2,   b = c . u,   d = |c|^2
tau = (b + sqrt(b^2 + a * d)) / a
```

Every freighter is faster than every cycler (`P6-14`), so `a > 0`. Then `b^2 + a * d` is not
negative, and since the product of the two roots is `-d / a <= 0`, exactly one root is not negative:
a meeting always exists, and the formula gives it. It is the earliest meeting. When `b < 0` the sum
in the numerator loses digits to cancellation, so `meetCycler` evaluates the same root as
`d / (sqrt(b^2 + a * d) - b)`, which is equal to it and has none. Then:

```text
out_ms    = ceil(tau)
arrive_at = t0 + out_ms
M         = p(arrive_at)                                         (the meeting point)
back_ms   = travelDurationMs(distance(M, S), freighter speed)
return_at = arrive_at + back_ms
```

The distance that the freighter still lacks, `|c + u * tau| - v * tau`, falls as `tau` grows, so
rounding `tau` up to a whole millisecond keeps `M` within the freighter's reach:
`distance(M, S) <= v * out_ms`. The return leg is computed from `M`, the point where the freighter
actually is, and not from where the cycler was at commit. Since the freighter flew straight from `S`
to `M`, the two legs cover the same distance, and `back_ms` differs from `out_ms` only by the
rounding to whole milliseconds, by at most one. The values are computed in double precision from the
stored path, the station's position and the commit time. Addition, multiplication, division and the
square root are correctly rounded on every platform, so the API, the browser and the harness get the
same result from the same inputs. For that reason a length is computed here as the square root of
the sum of the squares, and not with `Math.hypot`, which `distanceUnits` uses today and whose
rounding the language leaves to the engine. `arrive_at`, `return_at` and `M` are computed once, at
commit, and stored on the trip row (`meet_x`, `meet_y`). Nothing computes them again.

**Reach.** A trip is refused with `cycler_out_of_reach` when `arrive_at >= closes_at`: the cycler
would have left the map before the freighter met it (open question 6). A freighter that leaves later
never arrives earlier, so each station has one last instant at which a delivery is still accepted:
the week's end less the flight to the exit point,
`closes_at - travelDurationMs(distance(B, S), freighter speed)`, moved back by the millisecond or two
that the rounding takes. `lastDeliveryInstant` starts from that value, steps back until
`meetCycler` accepts, and then forward while the next millisecond is still accepted. In exact
arithmetic the start is never too early, so the forward step is a guard against the rounding of the
start: with it the result is the last accepted instant by construction. The refusal carries that
instant and `closes_at`, and the read route gives it per station, so that the page can say "deliver
before". With the current map and a freighter of 300 units per minute it lies at most about 47
minutes before the end of the week.

| When        | Delivery trip                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit      | The goods leave the inventory and are consumed. `committed_units` and the player's contribution rise. The reward goes from the issuer's contract account to transit. `arrive_at`, `return_at` and the meeting point are stored. |
| `arrive_at` | The freighter meets the cycler. The reward moves from transit to the wallet.                                                                                                                                                    |
| `return_at` | Nothing. The freighter is free.                                                                                                                                                                                                 |

- **Counted at commit.** The contract's progress rises when the freighter is committed, as a hub's
  stock does (ADR-0009, section 3). `committed_units` therefore always includes cargo in transit,
  there is no second number, and the demand cannot be oversubscribed. If deliveries were counted on
  arrival, ten freighters could aim at the last hundred units and nine would arrive at a filled
  contract.
- **Checks at commit.** Against the station, under the station lock: the Trade Dock is at least at
  `min_trade_dock_level`, else `contract_locked`; a freighter is free; the cargo fits; the inventory
  holds the goods; and the freighter meets the cycler before `closes_at`, else `cycler_out_of_reach`.
  The path of a week never changes, so this check needs no lock on the week. Then under the cycler
  lock: the week is open at `t0` and has no successor, else `contract_closed` (section 8); every
  contract named belongs to that week, else `contract_not_found`; and
  `committed_units + q <= demand_units`, else `contract_demand_limit` with the largest quantity that
  fits. There is no check per player. A line is refused as a whole and never cut, and the trip is all
  or nothing, so a trip always moves the quantities the player confirmed.
- **Filled.** The commit that brings `committed_units` to `demand_units` also writes `filled_at`, its
  commit time. The next week's controller reads it.
- **The reward is fixed and exact.** `reward = q * reward_per_unit`, in whole credits with no
  rounding (ADR-0008, section 5). Every unit of a contract pays the same to every player for the
  whole week, so there is no price to move, no limit field on a delivery line, and nothing to gain by
  delivering in parts. No commission is taken on a delivery. A quote can go stale in two ways: other
  players take the remaining demand first, or the cycler moves on. The second changes the trip times
  by little and never the reward.
- **Paid on arrival** (open question 1). The reward is posted to the player's transit account at
  commit and moves to the wallet at `arrive_at`, when the freighter meets the cycler, by the same
  settle step as sale proceeds. `arrive_at` always lies inside the week. If the owner moves sale
  proceeds to commit, rewards move with them.
- **Final.** A committed delivery cannot be recalled (D20). The goods are gone at commit and the
  reward is certain.
- **Station-local.** The trip row stores its times and its meeting point, and each line stores its
  reward. At `arrive_at` the settle reads only the trip rows and the player's two accounts, never the
  contract and never the week's row, so a player who is away is paid at the same time with or without
  the worker. A settle never computes the cycler's position.

### 8. The end of a week (D29)

At `closes_at` the cycler leaves the map and the week's contracts close:

- A delivery counts for a contract if and only if its trip was committed at a time `t` with
  `opens_at <= t < closes_at` and meets the cycler before `closes_at`. Both are checked at commit, so
  every delivery that counts is also paid inside its week. Only the empty return leg of a freighter
  may end after `closes_at`, and nothing depends on it.
- A commit at or after `closes_at` is refused with `contract_closed`, and one in the last minutes
  before it with `cycler_out_of_reach` when the freighter would come too late. A commit that reaches
  the cycler lock after the week's successor was created is refused with `contract_closed` too,
  whatever its own time: the successor was sized from the final progress, which must not change
  afterwards. This can only happen to a commit that was in flight at the boundary. Goods made for a
  contract that closed stay in the station and can be delivered to a later contract or sold.
- The demand that was not delivered, `demand_units - committed_units`, lapses. It is not carried
  into the next week, and nobody is penalised. It is what makes the next contract of the template
  smaller and better paid, which is the owner's rule for a partial contract. A penalty is excluded
  by the cozy pillars.
- Nothing is written when a week closes: "closed" is `closes_at <= now`, and "filled" is
  `committed_units = demand_units`. Every counted delivery was committed before `closes_at`, so the
  progress and the leaderboard of a contract are final at that instant and never change again.

### 9. Leaderboard (D25)

Each contract has a participation leaderboard: its contributions, one row per player with the units
delivered and `reached_at`, the commit time of that player's latest delivery to it. The order: more
units ranks higher; with equal units, the earlier `reached_at` ranks higher (the player who got there
first); a remaining tie is broken by the player id, so the order is total and stable. The board shows
display names, and it is public, like the contract. Contracts and contributions are never deleted in
the MVP, so the board of every past week stays readable: that history is what the perks for top
contributors will be computed from. The perks, and standings over several weeks, are beyond the MVP
(roadmap section 15). A rank gives nothing in the MVP. There is no tier, no threshold and no limit per
player: the board is the only thing that tells the contributors apart, and one large station may hold
most of it.

### 10. Faucet and sink, measured

A delivery posts one movement of kind `contract_reward` (tag faucet, ADR-0008) from the contract
account of the issuing hub to the player's transit account. That account is a system account and may
go below zero: its negative balance is the total the issuer has paid. The credits one week can add
are bounded by the sum of `budget_credits` over its contracts, a number known when the week opens and
equal to the base budgets times the average number of daily active players. What a week does add is
the units delivered times the reward, contract by contract. Delivered goods are destroyed: they leave
the inventory and enter no stock. A delivery is the only way a finished good leaves the game other
than being built into a station.

Credits leave the players only through hub trading (ADR-0008, section 7), so the money supply grows
by what the contracts issue less what the hubs take back. That is the intended result of the owner's
decision that credits are for trading. On 2026-12-15 the owner made a target for the ratio of sinks
to faucets a config value (ADR-0008, amendment): `contracts.json` accepts an optional
`sink_faucet_target` (`P6-14`), the balancing pass (`P7-12`) decides whether to set it, and no rule
of this record enforces it. Three things bound the growth: a week adds at most its budgets, a reward
is never above twice the base value of the goods, and hub prices follow the stock and not the money
in the game. The harness (`P7-06`) reports per week the budgets, what the contracts issued, what the
spread and the commission took back, the money supply in total and per player, and the units
destroyed. It asserts the identities of the ledger and the weekly bound, and no balance.

### 11. Locks

The row of the contract week is the lock of the week's contracts, as the hub row is the lock of a
hub's stock. `withCyclerLock(tx, contractWeekId)` takes it with `SELECT ... FOR NO KEY UPDATE` on
`contract_weeks`, and it covers the week's contract rows and their contribution rows. This record
confirms its place in the lock order of ADR-0003: it stands at step 5, where the hub row stands. A
transaction that holds a station lock locks one hub row or one contract week row, never both. That
is why a trip does not mix trade lines and delivery lines.

The commit of a delivery trip runs in one transaction:

1. Lock the own station row (`withStationLock`) and settle it.
2. Check the command against the settled station (Trade Dock level, free freighter, cargo,
   inventory) and compute the meeting with the cycler from the week's path, read without a lock.
   Refuse with `cycler_out_of_reach` if it comes too late.
3. Lock the contract week row (`withCyclerLock`).
4. Check the week (open, no successor) and every line against its contract.
5. Lock the contract accounts of the issuers named, in ascending account id (step 6 of ADR-0003).
6. Write the contract rows (`committed_units`, and `filled_at` when full), the contribution rows,
   the inventory, the trip with its times and meeting point, its lines, the ledger transaction and
   the journal entry. Then finish the station settle: save the station row and rewrite the wake row.

A contribution row is written only by its own player's commit. The hub lock covers no contract row,
so a delivery and a trade at a hub never wait for each other. All deliveries of a week wait for one
another on the week's row, each for one short transaction. The creation of a week (section 6) locks
the row of the predecessor week and then inserts the row of the new one. It is the one transaction
that touches two contract week rows, it takes them in the order of their `opens_at`, and it holds no
station lock and no hub lock. A delivery holds only one week row, so the two cannot form a cycle. The
path on a week's row never changes, so reading it needs no lock.

The connection rows of section 4 are outside the lock order. The authentication step writes
`last_seen_at` and the connection-day row in a statement of its own, before the request's
transaction starts and while no lock is held, and only for the player who makes the request. The
count for a new contract reads the connection-day rows without a lock. ADR-0003 (section 5) already
names the contract week row beside the hub row, the creation that locks two of them, the
world-scoped event that opens a week and the connection rows.

### 12. Late game (D30)

Contracts are late game, and a new player should focus on upgrading the station. Three things follow.
First, contracts ask only for advanced materials, which need the whole production chain and which a
young station needs for its own upgrades. Second, a station may deliver only when its Trade Dock is
at least at `min_trade_dock_level` (first value 3, and 5 since the balancing pass `P7-12`). The commit already reads the Trade Dock level for
the freighters, so the gate is one more check against the station and needs no new state. A gate on
the mere presence of a Trade Dock would be simpler, but the Trade Dock is built in the first session
(ADR-0009, section 7), so it would not keep contracts out of the early game. Third, the web client
shows no contracts to a station below the gate: no navigation entry and no contract list in the
cycler's panel. The cycler itself is drawn on the map for everyone. The read routes stay public, and
the page opened by its address shows the contracts read-only with the level that opens them.
Contracts are not part of the guided first session (`P8-01`). A station below the gate is counted as
active like any other (section 4).

### 13. Fairness and abuse

- _A few players fill the contract._ Accepted: the owner decided against a limit per player (D28).
  What limits the effect is the size of the demand, sized so that all active players together need
  most of the week, and a contract that the strongest stations fill early is followed by a larger
  one. A small station can still find a contract full near the end of a week. Nothing it owns is lost
  by that: the goods stay in the station and the next week opens a new contract.
- _Several accounts._ There is no share per account to multiply, so extra accounts give no extra room
  on a contract. An extra registered account that connects once a day raises the budget by
  `base_budget_credits` per contract, and one request is enough. That enlarges the demand at once and
  raises the reward in the weeks after, because the idle accounts deliver nothing, the larger
  contract is not filled and the controller pays more, up to `p_max`. So accounts kept active only to
  be counted can hold a template at `p_max` with a demand nobody exhausts. The gain is bounded:
  credits are still paid only for goods that were made and delivered, at no more than `p_max` per
  unit. Guests are not counted. The guards are those against account farming: a rate limit on account
  creation and the cleanup of abandoned guests (`P8-06`). The threat model of `P7-07` names it.
- _Holding back._ Players who agree not to fill a contract get a higher reward next week, and the
  goods they held back are still theirs to deliver then. A week pays at most its own budget, and the
  part not claimed lapses, so holding back never brings more credits per week than filling the
  contract does. It brings the same credits for fewer goods: up to a factor of 1.25 per week, and at
  most the ratio of `p_max` to the reward the template would settle at. It works only while every
  large supplier takes part, because any player who delivers anyway takes the reward. A group that
  controls the supply can also fill a contract just after the target time instead of early, which
  keeps the reward from falling. Both are accepted in the MVP: the price range bounds them and nobody
  loses anything by them. `P7-07` names them, and the harness runs the same world with and without a
  group that holds back.
- _Buying at a hub to deliver._ A player may buy an advanced material at a hub and deliver it, in two
  trips. The purchase raises that hub's price with every unit, it is bounded by the demand, and it
  removes goods from the hub's stock, which nothing else does. It is ordinary play.
- _Where the station lies._ A station near the week's path has shorter delivery trips. It gains
  freighter time and nothing else: the reward per unit is the same and the demand is open to everyone
  from the first instant of the week. The path changes every week and favours no side of the map. It
  does favour the centre on average, and a station cannot move (open question 7).
- _Knowing the path._ The path of the current week is public from the moment the week exists. The
  path of a later week follows from the seed and the week, and the seed is in the config. A player who
  works it out gains nothing: stations do not move, and neither the reward nor the demand depends on
  the path.
- _The last minutes._ A station far from the exit point is refused a little earlier than one near it.
  The page shows each station its own last instant, so nobody learns it from a refusal.
- _Pressure._ A weekly deadline and a ranking add some pressure to a cozy game. Nothing is lost by
  not taking part, the reward per unit is the same for everyone, a rank gives nothing in the MVP, and
  a new player is not shown contracts at all.

### 14. Worked example: one delivery trip

The template values are the first values of section 3. The station, the freighter and the random
draws are illustrative.

**The week and its path.** The week of Monday 2027-01-04 opens at 00:00:00 UTC (`opens_at`) and
closes on Monday 2027-01-11 at 00:00:00 UTC. Suppose the random source, seeded with `cycler.seed` and
`opens_at`, first picks west to east, then 0.25 and then 0.625. With a margin of 0.1 the entry point
lies at the fraction `0.1 + 0.25 * 0.8 = 0.3` of the west side and the exit point at
`0.1 + 0.625 * 0.8 = 0.6` of the east side:

```text
A = (0, 3000)      B = (10000, 6000)      length 10,440.31 units      speed 1.036 units per minute
u = (10000, 3000) / 604,800,000 = (1.65344e-5, 4.96032e-6) units per ms
```

The week has two contracts: Mars asks for `station_parts` at 3,000 credits per unit with a demand of
800, and the Moon for `rig_kits` at 2,400 credits per unit.

**The commit.** Ada's station stands at `S = (4000, 5000)`. Its Trade Dock is at level 3, with a free
freighter of 500 cargo units at 300 units per minute (`v = 0.005` units per ms). On Wednesday
2027-01-06 at 12:00:00 UTC, `t0 - opens_at = 216,000,000` ms, Ada commits a trip to the cycler with
10 `station_parts` for the Mars contract and 5 `rig_kits` for the Moon contract.

1. The API takes Ada's station lock and settles her station to 12:00:00.
2. It checks the station: the Trade Dock is at level 3, at least `min_trade_dock_level`; a freighter
   is free; 15 units fit in 500; the inventory holds the goods. It reads the week's row without a
   lock and computes the meeting:

   ```text
   p(t0) = A + u * 216,000,000 = (3571.43, 4071.43)
   c     = p(t0) - S = (-428.57, -928.57)            |c| = 1,022.70 units
   a     = 0.005^2 - |u|^2 = 2.49997e-5
   b     = c . u = -0.0116922
   d     = |c|^2 = 1,045,918.37
   tau   = (b + sqrt(b^2 + a * d)) / a = 204,074.36 ms
   out_ms    = 204,075                   arrive_at = 12:03:24.075
   M         = p(arrive_at) = (3574.80, 4072.44)      distance(M, S) = 1,020.37 <= 0.005 * 204,075
   back_ms   = travelDurationMs(1,020.37, 300) = 204,075
   return_at = 12:06:48.150
   ```

   `arrive_at` is before `closes_at`, so the cycler is in reach. The cycler moved only 3.5 units while
   the freighter flew.

3. It takes the cycler lock on the `contract_weeks` row of the week.
4. It checks the week (open at 12:00:00, no successor yet) and the lines: both contracts belong to the
   week, and neither demand is exceeded.
5. It locks the contract accounts of the Mars hub and of the Moon hub, in ascending id.
6. It writes:
   - the Mars contract: `committed_units` plus 10; the Moon contract: plus 5;
   - Ada's two `contract_contributions` rows: plus 10 and plus 5 units, `reached_at` 12:00:00;
   - `station_inventory`: 10 `station_parts` and 5 `rig_kits` less, consumed;
   - `trade_trips`: destination this contract week, launched 12:00:00, `arrive_at` 12:03:24.075,
     `return_at` 12:06:48.150, meeting point (3574.80, 4072.44);
   - two `trade_trip_lines` of side `deliver`, with rewards of `10 * 3,000 = 30,000` and
     `5 * 2,400 = 12,000` and no commission;
   - one ledger transaction of two `contract_reward` movements: Mars contract account to Ada's transit
     30,000, Moon contract account to Ada's transit 12,000;
   - the journal entry; the station row, and the wake row moved to 12:03:24.075.

At 12:03:24.075 the settle posts `transit_release` of 42,000 to Ada's wallet, dated then, and at
12:06:48.150 the freighter is free. Neither step reads the contracts or the week.

### 15. Worked example: refused in the last minutes

Ben's station stands at (500, 500), far from the exit point `B = (10000, 6000)` of the same week. The
flight from his station to `B` takes `travelDurationMs(10,977.25, 300) = 2,195,450` ms. A freighter
that leaves at `closes_at` less that flight meets the cycler at `closes_at` exactly, which is refused,
so `lastDeliveryInstant` steps back one millisecond: the last commit accepted is at Sunday 2027-01-10
23:23:24.549 UTC, and its freighter meets the cycler at 23:59:59.999, at the edge of the map.

Ben commits a delivery at 23:30:00. Step 2 computes the meeting: the cycler is at (9970.24, 5991.07)
and the freighter would meet it after 2,196,783 ms, at Monday 00:06:36.783, which is after
`closes_at`. The trip is refused with `cycler_out_of_reach`, the last instant 23:23:24.549 and
`closes_at`. The refusal comes before the cycler lock, so no shared row is touched, and the
transaction rolls back with the settle of Ben's station. His goods stay in the station. The
contracts page had shown him "deliver before 23:23" all week.

### 16. Worked example: two players for the last units

On Sunday afternoon the Mars contract has `committed_units` 790 of a demand of 800. Bea and Cal both
read 10 units left, and both commit 8 `station_parts` at 15:00:00.000, from their own stations.

1. Each takes its own station lock, settles and checks its station, and computes its meeting. Neither
   waits for the other.
2. Both ask for the cycler lock. Bea's request gets it, and Cal's waits on the `contract_weeks` row.
3. Bea's check reads `committed_units` 790: `790 + 8 <= 800`. Her trip is written, the contract is at
   798 and not full, and she commits.
4. Cal's request gets the cycler lock. Its read of the contract is a new statement and sees 798:
   `798 + 8 > 800`. The trip is refused with `contract_demand_limit` and the largest quantity that
   fits, 2. Nothing of it is written.
5. Cal commits again with 2 units. The contract reaches 800, and the commit writes `filled_at`, its
   own commit time. The next week's controller reads that time.

No freighter flies toward a contract that is already full, and no player was cut to a quantity they
did not confirm.

### 17. Worked example: four weeks of one template

The Mars `station_parts` template: reference value 3,000, so `p_min = 1,500` and `p_max = 6,000`;
`seed_price_credits` 3,000 and `base_budget_credits` 60,000 (illustrative); target 514,080,000 ms.

| Week | Player days | Budget    | Reward | Demand | Delivered | Result                                 | Paid      |
| ---- | ----------- | --------- | ------ | ------ | --------- | -------------------------------------- | --------- |
| 1    | 280         | 2,400,000 | 3,000  | 800    | 500       | partial                                | 1,500,000 |
| 2    | 280         | 2,400,000 | 3,750  | 640    | 640       | filled after 3.5 days (302,400,000 ms) | 2,400,000 |
| 3    | 280         | 2,400,000 | 3,000  | 800    | 800       | filled after 6.5 days (561,600,000 ms) | 2,400,000 |
| 4    | 350         | 3,000,000 | 3,000  | 1,000  |           |                                        |           |

- **Week 1** is the first contract of the template: it takes the seed. 280 player days are an
  average of 40 players, so `budget = floor(60,000 * 280 / 7) = 2,400,000` and
  `demand = floor(2,400,000 / 3,000) = 800`. The players deliver 500.
- **Week 2** follows a partial contract: `raw = ceil(3,000 * 800 / 500) = 4,800`. The step bound
  caps it: `step_high = floor(3,000 * 1,250 / 1,000) = 3,750`, inside the price range. The demand is
  `floor(2,400,000 / 3,750) = 640`: smaller and better paid. The players fill it after 3.5 days.
- **Week 3** follows a contract filled early: `raw = floor(3,750 * 302,400,000 / 514,080,000) =
2,205`. The step bound raises it to `step_low = ceil(3,750 * 1,000 / 1,250) = 3,000`. The demand is
  800: larger and paid less. The players fill it after 6.5 days, after the target time.
- **Week 4** follows a contract on target: `raw = 3,000`, unchanged. The week before had 350 player
  days, 50 players on average, so the budget is `floor(60,000 * 350 / 7) = 3,000,000` and the demand
  `floor(3,000,000 / 3,000) = 1,000`. The reward stayed, and the amount grew with the players.

### 18. Worked example: one week of connections

The count for the week that opens on Monday 2027-01-04 covers the UTC days from Monday 2026-12-28 to
Sunday 2027-01-03. Five players connect in that time:

| Player | Account at counting time            | Connections              | Rows | Counted |
| ------ | ----------------------------------- | ------------------------ | ---- | ------- |
| Ada    | registered                          | every day                | 7    | 7       |
| Ben    | registered                          | Monday and Thursday      | 2    | 2       |
| Cy     | registered                          | Sunday at 23:59 only     | 1    | 1       |
| Dee    | guest                               | every day                | 7    | 0       |
| Eve    | guest until Friday, then registered | every day from Wednesday | 5    | 5       |

On Monday 2026-12-28 Ada sends requests at 09:00, 09:02 and 09:10. The first sets her
`last_seen_at` to 09:00, which lay in an earlier day, and inserts her row for 2026-12-28. The second
is within the five minutes and writes nothing. The third sets `last_seen_at` to 09:10 and inserts
nothing, because the day's row exists. At the end of the week Ada's and Cy's `last_seen_at` both lie
on Sunday 2027-01-03: one timestamp would count them the same, while their rows count seven days and
one day. Dee's rows exist and are not counted, because Dee is a guest. Eve's rows from Wednesday on
are counted, because she registered before the count. If Ada sends a request at Sunday 23:58 and
another at Monday 00:01, the second writes despite the throttle, because it lies in a new UTC day: it
sets `last_seen_at` and inserts her row for Monday 2027-01-04, which belongs to the count of the next
week.

`counted_player_days = 7 + 2 + 1 + 5 = 15`, above the floor of `7 * 1`. With `base_budget_credits`
60,000 the budget is `floor(60,000 * 15 / 7) = 128,571`, and at the seed reward of 3,000 the demand is
`floor(128,571 / 3,000) = 42` units.

## Consequences

- **The economy has a renewable faucet and a sink for finished goods**, both in one place, and both
  bounded per week by numbers known when the week opens.
- **Nothing ticks.** A week is created by whichever caller comes first, a cycler is a closed form of
  the time, and a close writes nothing. The worker makes a week open on time and is not needed for
  correctness.
- **Contract week rows are contention points.** All deliveries of a week queue on one row, each for
  one short transaction. Trades at hubs do not.
- **The controller needs tuning data.** `base_budget_credits` is a guess until the harness (`P7-06`)
  and real play measure what stations make. A template that sits at `p_min` or `p_max` signals a
  wrong budget (`P8-08`).
- **Players who are counted but do not deliver raise rewards.** It is bounded by `p_max` and named
  in the threat model of `P7-07`.
- **Follow-up work:** `P6-14` (config), `P6-15` (domain rules), `P6-16` (weeks, connections and
  creation), `P6-17` (delivery trips in the settle), `P6-18` (commands and routes), `P6-09`
  (concurrency and invariants), `P7-10` and `P7-11` (contracts page, cycler on the map), `P7-06`
  (harness), `P7-07` (threat model), `P8-01` (no contract in the guided first session).
- **Rules every later change must respect:**
  - compute the path, the position, the meeting, the reward and the demand only with the functions
    of `packages/domain/src/contract`;
  - change `committed_units` and contributions only in a delivery commit, under `withCyclerLock`;
  - never change the reward, the demand or the path of an existing row;
  - lock a contract week only after the station, and never together with a hub;
  - fix every outcome of a delivery at commit and store it on the trip row;
  - delete no contract and no contribution.
- **Open questions** are those listed in the context. Each changes a default of this record and is
  recorded by amending it.

## Alternatives considered

**No renewable source of credits (D23 option c).** Only the starting grant would bring credits in.
The hubs pay out a bounded total (ADR-0009), so the economy would run dry. **Hub stock that drifts
back to its target (D23 option a)** was the earlier source, and was rejected with D21.

**Contracts per player (D24 option a).** Each player would have their own contract. It removes the
shared goal the owner asked for and the leaderboard with it.

**Perks for top ranks in the MVP (D25 option c).** The owner kept just a leaderboard for the MVP. The
boards of past weeks are kept, so perks can be added later from the same data.

**Deliver instantly from the station (D26 option a).** No trip, no cycler and nothing to choose. The
owner decided that goods are flown to the cycler.

**Deliver to the issuing hub (D26 option b).** The design before the cycler. The owner replaced it.
It would also put contracts under the hub lock, so a freighter with goods for Mars and for the Moon
would lock two hubs, which the lock order forbids.

**Count a delivery when the freighter meets the cycler (D26 option d).** The progress would not
include cargo in transit, so several freighters could aim at the last units and all but one arrive
at a filled contract.

**A fixed reward and demand from config (D27 option a).** It would not follow the players, and the
contract would be either never filled or filled on the first day. The owner asked for an automatic
balance from the previous contract.

**A price curve, as at a hub (D27 option c).** Each unit would pay less than the one before, so
early deliverers would be paid more for the same goods and late ones would race. A reward fixed for
the week pays every unit the same.

**A pool split by rank (D27 option d).** A player's reward would depend on what others deliver after
them, so it could not be fixed at commit and paid on meeting.

**Players multiply the reward per unit.** The other reading of "multiply the base value". The reward
would grow with the world while each station's output does not, so a large world would pay more for
the same goods. With a budget, the amount grows with the players and the reward per unit follows only
how well contracts are filled.

**A cap per player (D28 options b and c).** The roadmap's earlier default. The owner withdrew it:
"keep just a leaderboard".

**Carry the unfilled demand into the next week (D29 option b).** The demand would pile up when the
players cannot meet it, against the owner's rule that a partial contract is followed by a smaller
one. **A penalty (D29 option c)** breaks the cozy pillars.

**Open contracts with the Trade Dock (D30 option a), or at a station or player level (D30 option
c).** The Trade Dock is built in the first session, so option (a) does not make contracts late game.
There is no station level (D5) and no player level, so option (c) would add one.

**One cycler per issuer, or per contract (D31 options b and c).** Two or more paths to read and two
or more trips to fly for the same week, and more locks for one set of contracts. "A cycler" is one.

**Accept a trip that meets the cycler after it left, and pay at the exit point.** A reward would be
paid by a cycler that is gone, and the end of a week would no longer be its last instant.

**Count active players by commands (D32 option a), or by a daily snapshot (D32 option c).** The owner
asked for the last connection date. A snapshot is a tick and loses a day when it runs late (section
4).

**Count guests.** One click would add a counted player and raise the budget (open question 2).

**A curved or orbital path, or a cycler that stops.** A straight line between opposite sides is what
the owner described, and it gives a position and a meeting in closed form. Other paths wait for what
play shows (roadmap section 15).
