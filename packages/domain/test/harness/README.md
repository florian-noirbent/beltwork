# Economy harness

The economy harness (roadmap item `P7-06`) plays the bot players of the live game
(`@beltwork/bots`, ADR-0015) through the domain for simulated weeks and reports what their play
does to the economy: hub prices and stocks, contract rewards and demands, the ledger's faucets and
sinks, the money supply, the income of each bot and the effect of a station's position on its
delivery trips. The bots act through an API of the harness that answers in memory, in the shape of
the real one, by calling the functions that production runs (`simulateStation`, the mining launch,
the construction rules, `quoteTrip` and `commitTradeTrip`, `quoteDeliveryTrip` and
`commitDeliveryTrip`, `cyclerPath`, `sizeContract` and `ledgerPostings`). It needs no database,
reads no clock and draws its random numbers from a seed: the same config and options always give
the same run.

## How to run it

- `npm test -w @beltwork/domain` runs `economy.test.ts`, the CI test. It plays eight weeks on the
  repository's config and asserts the rules of the design listed in the roadmap item. It asserts
  no target for the ratio of sinks to faucets, for the growth of the money supply or for what
  hauling earns: those are measured, not asserted.
- The same command runs `tuning.test.ts`, the figures of the contract budgets that only a run can
  measure. It plays twelve weeks with 10 and with 14 daily active players and asserts that more
  players raise every reward, that every reward stays inside its price range, and the target
  of the final balance pass (`P8-08`): the same multiple of the reference value for every
  template within a factor of 1.2. The budgets were tuned again on 2026-12-24 for the live bots;
  the test shows that the budgets of the pass, doubled as the templates take turns, are further from it (the numbers are at the top of the
  file). A change to the bots can move the multiples enough to fail it.
- `npm run economy:simulate` plays a long run (26 weeks by default) and prints the report described
  below. Options, each optional, follow `--`, as in
  `npm run economy:simulate -- --weeks 8 --players 10 --players-change 5:14`:
  - `--weeks <n>`: contract weeks to play.
  - `--players <n>`: daily active players, 10 by default.
  - `--players-change <week>:<n>`: from week `<week>` (counted from 1) on, `<n>` daily active
    players. The number changes once at most.
  - `--seed <text>`: the seed of the cycler paths, `cycler.seed` of `contracts.json` by default.
  - `--drift-half-life-days <days>`: a return of every hub stock towards its `target_stock`, which
    the game does not have (D21). It exists only to measure owner question Q1 of
    `gameconfig/README.md` and is never applied outside the harness.

## Files

- `rules.ts` reads everything the harness uses from the config. The harness adds no game number
  of its own.
- `world.ts` holds the bots' stations, the hubs, the contract weeks and the ledger, and runs every
  command in the API's order: the station check, the quote, the commit, then the writes of the
  commit. It keeps the books of the goods, and throws when a hub trade changes the goods of the
  world or a delivery removes other units than it delivers.
- `markets.ts` keeps the hub stocks and the trade log; `board.ts` creates the contract weeks as
  `ensureContractWeek` of the API does; `ledger.ts` keeps the accounts of ADR-0008 in memory.
- `api.ts` is the game API of one bot: it answers the routes a bot session uses, in the shape of
  their contracts, from the world. `instant.ts` writes the instants of those answers.
- `run.ts` is the run and the default stations. It is a discrete event simulation on one clock:
  a bot session (`runBotSession`, without a language model) runs until it waits, then the earliest
  waiting event goes on.
- `report.ts` computes the report; `format.ts` prints it; `simulate.ts` is the command line.

## The bots

Every bot owns one station at a fixed position and is played by a profile of `bots.json`, with the
default strategy of the profile's archetype. Its sessions are drawn from the profile: the sessions
a day, their length, the active hours and the days skipped. So a change of the live bots' rules or
of `bots.json` changes the run.

| bot                        | station                                                 | profile             |
| -------------------------- | ------------------------------------------------------- | ------------------- |
| `miner`                    | docks and a small Trade Dock                            | `casual_miner`      |
| `refiner`                  | a refinery                                              | `workshop_refiner`  |
| `hauler`                   | a large Trade Dock at the centre                        | `market_hauler`     |
| `dumper`                   | large docks and Trade Dock                              | `station_builder`   |
| `contractor-large`         | every building at its last level, at the centre         | `cycler_contractor` |
| `contractor-small`         | a small station at the middle of an edge                | `cycler_contractor` |
| `contractor-medium-centre` | a medium station at the centre                          | `cycler_contractor` |
| `contractor-medium-corner` | the same station in a corner: only the position differs | `cycler_contractor` |
| `latecomer`                | a new station that joins in the third week              | `cycler_contractor` |

Each bot has its own asteroids, one of each template at the nearest distance the template is
found, and the map shows it no other station. The harness does not share asteroids, and offers no help
crates (ADR-0023).

The number of daily active players is an input of the run, not the number of bots: it sizes the
contract budgets (D28), and the bots stand for the players who deliver most.

## The report

The report is Markdown text, one section per heading below, in this order. Credits are whole
credits with thousands separators, times are hours or minutes with one decimal, shares are
percent, and a ratio is in thousandths (permille). A dash means "none".

### Header

The number of weeks, the daily active players and their change, the cycler
seed and the hub stock drift (none, the rule of the game, unless the run sets one). A table lists
every bot with its role, a short label, its station position and the week it joins.

### Weeks

One row per contract week: its opening day, the daily active players its budgets count (the seven
days before it), the cycler's path (direction, entry point and exit point), the sum of its
budgets (what its contracts could issue), what its contracts did issue, and the money supply at
its end in total and per bot that had joined.

### Contracts

One row per week and contract: the budget, the reward per unit, the demand, the units delivered,
the fill ratio, the hours from the week's opening to the commit that filled it ("on target" when
that is at or after the target time of `target_fill_permille`), the step of the reward against
the week before in permille, the limit of the price range the reward is at (`min` or `max`), and
the bot that delivered the most units with its share. Below the table: the number of weeks each
template's reward spent at a limit, and the credits, the units and the credits per unit that the
delivering bots received over the run, so that the runs with both policies can be compared.

### Faucets and sinks

One row per week: the credits of each ledger entry kind, the hubs' net payout (`hub_sale` less
`hub_purchase` and `commission`), the ratio of sinks to faucets, the same ratio gross, where the
ratio stands against `sink_faucet_target`, and the units the contracts destroyed. The ratio counts
the hubs net, so that goods sold to a hub and bought back are not a faucet and a sink of the same
credits: its faucets are the starting grants, the contract rewards and the hubs' net payout when
it is positive, and its sinks are the hubs' net intake when it is negative. The gross ratio counts
every entry as the ledger tags it. Below the table: the range of `sink_faucet_target` and the weeks
outside it, or a line that the config sets none, as today (credits are only for trading with the
hubs, owner decision of 2026-12-22). Neither the CI test nor the script fails because
of the ratio.

### Delivery trips

One row per week and delivering bot: its delivery trips, their mean outbound time (commit to
meeting) and their mean total time (commit to return), in minutes. A second table gives the same
per station position over the run.

### Hubs

One row per hub commodity: its seed (`target_stock`), `max_stock`, its stock at the end, the
lowest and highest hourly sample, the spot and bid prices at the end, the hours it spent full
(less room than a full freighter) and empty (less stock than a full freighter), the hour it was
first full, the units sold to it and bought from it, the credits it paid out net (sale proceeds
less commissions less purchase costs) beside the bound of the design (`(1 - spread / 2)` times
the value of the curve from `target_stock` to `max_stock`, roadmap section 12, point 2), and the
units the drift added, net. The bound holds only without drift: a drift that removes units lets
the hub buy them again.

### Bots

One row per bot that joined: the credits it earned (its wallet and transit at the end less its
starting grant), per hour since it joined and per unit sold or delivered, the units it sold,
bought and delivered, its rig loads, its launches refused because its storage was full, the load
of each factory (the time its cycles would take at full speed as a share of the time since it
joined), its net worth and its share of the bots' total. Below: the Gini coefficient of net worth
and the mean rig round trip of each bot by asteroid template.

### Money supply by day

The money supply (every wallet and transit account) at the start of each day and at the end of
the run, in total and per bot that had joined, and its growth per daily active player and week
over the run.

### Goods by cause

One row per resource: the units at the start (the hub seeds), the starting kits of the stations,
the units mined, the stations' own production and consumption (factories and the water burn), the
construction costs, the units the bots threw away, the units delivered to contracts, the units of the drift and the units at the
end. The end is the sum of the others. A hub trade does not appear: it only moves units between a
station, a freighter and a hub.

### Refusals

Every refused command, counted by bot, action and the domain's refusal code.
