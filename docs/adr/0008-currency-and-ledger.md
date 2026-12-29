# ADR-0008: Currency and double-entry ledger

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (the owner made a floor under the commission, goods that only hubs sell
  and a target ratio of sinks to faucets config values: "What the owner decided", section 7 and
  the consequences), 2026-12-16 (what the balancing pass `P7-12` decided for the three values:
  the note before the consequences)
- **Roadmap decision:** D8 (currency model)
- **Supersedes:** none
- **Superseded by:** none

## Context

Phase 6 of the [roadmap](../roadmap.md) adds money to Beltwork. Players sell goods at NPC trading
hubs, buy goods there, and are paid for deliveries to weekly contracts. Money is the part of the
game where a bug creates or destroys value, so it needs one model that tests can check exactly. This
record decides what the currency is, how it is stored, which kinds of movement exist and how each
one is rounded. [ADR-0009](0009-hub-markets.md) uses it for the hub markets and
[ADR-0011](0011-delivery-contracts.md) for the delivery contracts.

### What exists today

There is no currency in the code. No table stores a balance, no route returns one, and no command
costs or pays anything. The only number in credits is `base_value_credits` in
`gameconfig/resources.json` (from 1 for `water` to 30 for `station_parts` when this ADR was
written, and 100 times that since `P6-10a`), which the schema in
`packages/game-config/src/schemas/resources.ts` validates and which nothing else reads.
`gameconfig/README.md` calls it reference-only. Buildings cost nothing yet, and no building in
`gameconfig/buildings.json` names credits. A new station gets the resources of
`gameconfig/new-station.json` and no credits.

### What the owner decided

On 2026-12-14 the owner decided the shape of the economy (roadmap section 4):

- The market is a set of NPC trading hubs, each pricing its commodities from its own stock (D9 and
  D10, recorded in ADR-0009).
- Mars and the Moon open weekly delivery contracts that pay credits for advanced materials and use
  the goods up. They are both the item sink and the money faucet (D23, recorded in ADR-0011).
- "credits are for trading, not a buildings cost" (the owner's words, answer to question 4 of the
  contract questions). Buildings and upgrades cost resources and time only. Credits are earned from
  contracts and hub sales and spent on hub purchases.

The roadmap reads the last answer as closing the question of what credits buy, and it plans no
credit cost on a building. When this record was written, the game design document still carried
three further ideas as questions for the owner (section 7.3): goods that only hubs sell, a floor
under the commission, and a target of sinks at 80 to 100 percent of faucets.

**Amendment of 2026-12-15.** The owner answered those questions, in these words: "all that these
values are configureable and will be answered by the game design agent that is planned in the
roadmap". None of the three is a fixed rule. Each is a config value that the balancing pass of
roadmap decision D33 (`P7-12`) decides:

- the floor under the commission is `min_commission_rate` in `gameconfig/hubs.json` (`P6-07`; see
  ADR-0009, section 7);
- goods that only hubs sell are hub commodities with `hub_buys` set to false, which the hub sells
  and never buys (`P6-12`; see ADR-0009, section 1);
- the target ratio of sinks to faucets is the optional `sink_faucet_target` in
  `gameconfig/contracts.json` (`P6-14`), which the harness (`P7-06`) and the final balance pass
  (`P8-08`) measure against.

The first two are paid through the existing entry kinds `commission` and `hub_purchase`, both tagged
sink, so this amendment adds no entry kind and changes no rule of the ledger. A sink that needs an
entry kind of its own still comes with a new record that amends this one.

### What is planned

All of this is built: every item named here is merged (roadmap status of 2026-12-16).

`P6-02` builds the tables, the `Ledger` port and the wallet routes. `P6-05` and `P6-13` post the
trade entries, `P6-16` adds the contract accounts, and `P6-17` and `P6-18` post the contract
rewards. `P6-09` checks the invariants under concurrency, and the harness of `P7-06` reports the
money supply from the ledger.

## Decision

### 1. One soft currency in whole credits

The game has one currency, the credit. There is no premium currency and no second soft currency. Since
[ADR-0016](0016-store-and-vip.md) a pack sold for real money may contain credits. An
amount of credits is always a whole number: it is stored as `bigint`, computed with integers, and
any real-valued price is rounded to whole credits once, at the point named in section 5. No balance
and no entry is ever fractional, so the ledger sums exactly.

Credits are for trading. No building, building level, upgrade or other station action costs
credits. They buy goods at the hubs and nothing else. `P6-07` adds a config test that no cost in
`buildings.json` contains credits.

### 2. Accounts

Each balance lives in one row of `accounts`. An account has a kind:

| Account kind | Owner                       | How many            | May go below zero |
| ------------ | --------------------------- | ------------------- | ----------------- |
| `wallet`     | a player                    | one per player      | no                |
| `transit`    | a player                    | one per player      | no                |
| `hub`        | a trading hub               | one per hub         | yes               |
| `contract`   | a hub that issues contracts | one per issuing hub | yes               |
| `treasury`   | the world                   | one                 | yes               |

- The **wallet** holds what a player can spend.
- The **transit** account holds what a player has been credited at a commit and is not yet theirs to
  spend: the net proceeds of a sale and the reward of a delivery, until the freighter reaches the
  hub or meets the Aldrin Cycler (ADR-0009, section 5; ADR-0011, section 7). It is a separate
  account, and not a flag on the wallet, so that the wallet balance is exactly what a purchase may
  draw on and each step of a trip is one balanced posting.
- A **hub** account pays for what the hub buys and receives what it sells. Its balance is the
  opposite of the net credits the hub has paid to players. A hub needs no credits of its own to buy,
  which is why it may go below zero. ADR-0009 bounds how far.
- A **contract** account pays the rewards of the contracts that one hub issues. Its negative balance
  is the total its issuer has paid. It is kept apart from the hub account so that what the market
  paid and what the contracts paid can each be read from one balance, and so that a delivery never
  touches the account that the hub lock covers (section 6).
- The **treasury** pays the starting grant.

The `hub`, `contract` and `treasury` accounts are the system accounts. A check constraint keeps
every balance at or above zero, except for the system accounts. A player account that would go below
zero refuses the whole transaction: the trade command checks the wallet first and answers
`insufficient_funds`, and the constraint is the last line of defence.

A player's wallet and transit accounts are created with the player and are covered by the lock of
the player's station (ADR-0003, section 4). The world bootstrap creates the treasury, one account
per hub and one contract account per issuing hub, and never deletes one.

### 3. Double entry

`ledger_entries` is append-only. A row is one posting: an account, a signed amount in whole credits,
an entry kind, an effective time and the id of the transaction it belongs to. Every movement of
credits is two postings of the same kind: a negative one on the account the credits leave and a
positive one on the account they reach. A ledger transaction is the set of postings written by one
database transaction for one cause (a trip commit, the release of one trip, one starting grant),
and its amounts sum to zero. A trigger or deferred constraint rejects a transaction that does not sum
to zero (`P6-02`).

Each account stores its balance, and the balance is updated in the same database transaction as
the postings. So at every committed instant:

- the sum of all balances is zero;
- every stored balance equals the sum of the postings on that account;
- no wallet or transit balance is negative.

The effective time of a posting is the `effectiveAt` of the settle or command that writes it
(ADR-0003, section 2). The release of proceeds at `arrive_at` is therefore dated `arrive_at`, even
when the station is settled later.

### 4. Entry kinds and their tags

Every entry kind has exactly one tag, fixed in `packages/domain` beside the kind, so that a kind
without a tag does not compile. The tag states the direction of a movement:

- a **faucet** moves credits from a system account to a player account;
- a **sink** moves credits from a player account to a system account;
- a **transfer** moves credits between two accounts of the same player.

The MVP has these kinds and no others:

| Entry kind        | From             | To      | Tag      | Written by                                                 |
| ----------------- | ---------------- | ------- | -------- | ---------------------------------------------------------- |
| `starting_grant`  | treasury         | wallet  | faucet   | the creation of a player (`P6-02`)                         |
| `shop_grant`      | treasury         | wallet  | faucet   | the payment of a pack of the store (ADR-0016)              |
| `daily_gift`      | treasury         | wallet  | faucet   | the claim of a daily gift that is credits (ADR-0016)       |
| `hub_sale`        | hub              | transit | faucet   | the commit of a trip with a sale line (`P6-05`)            |
| `contract_reward` | contract account | transit | faucet   | the commit of a delivery trip (`P6-18`)                    |
| `hub_purchase`    | transit, wallet  | hub     | sink     | the commit of a trip with a purchase line (`P6-05`)        |
| `commission`      | transit          | hub     | sink     | the commit of a trip with a sale line (`P6-05`)            |
| `transit_release` | transit          | wallet  | transfer | the settle at the `arrive_at` of a trip (`P6-13`, `P6-17`) |

`hub_purchase` draws first on the transit account, up to what the same trip's sales left there,
and then on the wallet, as two movements of the same kind. The commission is its own kind, posted to
the hub's own account, so that there is no shared fees account that every trade would have to lock.
There is no entry kind for a building and no entry kind between two players: credits never move
from one player to another.

A new kind needs a tag, a writer and an update of this table, in an ADR.

### 5. Rounding

Each amount is rounded once, where it is computed, and always so that no credit is created out of
nothing:

- **Hub trades** (ADR-0009, section 2): proceeds are rounded down and costs up, once per trade line,
  so rounding favours the hub. The commission is rounded up: `ceil(proceeds * commission_rate)`.
- **Contract rewards** (ADR-0011, section 7): `quantity * reward_per_unit`, a product of two whole
  numbers, so nothing is rounded. The reward per unit and the budget are rounded when the contract
  is created, with the rule of ADR-0011, section 5, so that a filled contract never pays more than
  its budget.
- **The starting grant** is a whole number in the config.
- **Transfers** move a stored balance and are never rounded.

### 6. Locks

A wallet and a transit account are station-owned rows (ADR-0003, section 4): only a transaction that
holds the player's station lock writes them, so writing them never waits. A hub account is covered
by the lock of its hub row (ADR-0003, section 5): only a transaction that holds that hub lock writes
it. The contract accounts and the treasury stand at step 6 of the lock order of ADR-0003: a
transaction locks them after its station and after its hub or contract week, and when it needs
several of them it locks them in ascending account id. A delivery trip for contracts of both issuers
is the case that takes two of them.

### 7. Faucets, sinks and the money supply

The **money supply** is the sum of all wallet and transit balances. Transfers do not change it, so
it equals the faucet movements minus the sink movements at every instant, and it can be reported
per day, per week, per player and per entry kind from the ledger alone (`P6-02` adds the query). The
spread is not an entry kind: it is the difference between what players paid in `hub_purchase` and
received in `hub_sale` for the same goods.

Credits enter through the starting grant, hub sales and contract rewards, and leave through hub
purchases and the commission. The roles are not equal:

- **Hub trading is a bounded source, then a sink.** A hub pays from its own account, and what all
  players together can gain from one hub commodity is bounded by its `max_stock` (ADR-0009, section
  2). `hub_sale` is tagged faucet because of its direction, but the hubs taken together are not a
  renewable source: beyond that bound credits only flow back to the hubs, through the spread and
  the commission. A ratio of sinks to faucets is therefore only meaningful with the hub entries
  taken net.
- **The delivery contracts are the renewable source.** `contract_reward` is the only faucet that
  pays again every week. What one week can issue is bounded by the sum of the budgets of its
  contracts, known when the week opens (ADR-0011, section 10).
- **The spread and the commission are the sinks.** Both are paid only by players who trade at hubs.
  If `P7-12` configures goods that only hubs sell, their purchases are a third sink: `hub_purchase`
  entries that no earlier sale offsets. Nothing else takes credits out of the game, and the sink
  entry kinds stay `hub_purchase` and `commission`.

The money supply therefore grows, week after week, by what the contracts issue less what the hubs
take back. This is the intended result of the owner's decision that credits are for trading, and not
a fault to tune away. The game measures the money supply and what feeds and drains it. A target for
the ratio of sinks to faucets is optional config that `P7-12` decides (`sink_faucet_target`); the
harness reports the ratio against it, and no test asserts a balance of sinks and faucets. A larger
money supply does not raise a single hub price, because hub prices follow the stock and not the
money in the game (ADR-0009).

**Note of 2026-12-16: what the balancing pass decided.** Roadmap item `P7-12` set the three config
values. The floor under the commission is 3 percent (`min_commission_rate` 0.03). No goods are sold
only by hubs: under D21 such a stock never comes back, so the sink would end with the seed and a
late player would find the good gone. The target ratio of sinks to faucets is 40 to 100 percent
(`sink_faucet_target` 400 to 1000 permille). The spread and the commission therefore stay the only
sinks. The reasons, and the recommendation to the owner about a renewable sink, are in
`gameconfig/README.md`.

**Note of 2026-12-22.** The owner decided that credits are only for hub trading, so no target ratio is
needed: `sink_faucet_target` is removed from `gameconfig/contracts.json`. The schema still accepts one.

## Consequences

- **Value cannot appear or vanish unnoticed.** Every credit a player holds traces back to a tagged
  movement from a system account, and the three invariants of section 3 are property tests in
  `P6-02` and concurrency tests in `P6-09`.
- **Reports come from the ledger.** The money supply, its sources and its drains are queries over
  `ledger_entries`, with no counter kept beside them. The harness of `P7-06` reports them per week.
- **Every later money feature names its entry kind and tag first.** A perk, a fee or a new reward is
  an ADR change before it is code.
- **Inflation is accepted and measured.** With no sink beyond trading, the money supply grows with
  the number of active players and the weeks played. The bounds that hold are those of ADR-0009 (per
  hub commodity) and ADR-0011 (per week). The cap on purchases per player of `P7-07` limits what a
  rich player can do with the money.
- **The further sinks are config, decided by the balancing pass.** Goods that only hubs sell, a
  floor under the commission and a target ratio of sinks to faucets are config values (amendment of
  2026-12-15). `P7-12` decides whether each is used and its value, and the harness shows the effect
  on the money supply.

## Alternatives considered

**Barter only (D8 option b).** No currency, and trades are goods against goods. It removes the
ledger, but the hubs and the contracts both price in one unit, and a contract that pays in goods
would add goods to the game instead of taking them out. It would also give a player no way to save
value except as stock in storage.

**A soft and a premium currency (D8 option c).** A premium currency is a monetisation tool, and two currencies double every price and every
invariant.

**A balance column on `players` instead of a ledger.** Simpler to write, but nothing would show where
a credit came from, the faucet and sink totals could not be computed, and a bug that adds credits
would leave no trace. Double entry costs one table and gives all three.

**Decimal credits.** `numeric` amounts would allow fractional prices, but every sum would need a
rounding rule anyway, and D3 already makes all quantities whole. Prices are made fine enough instead
by scaling `base_value_credits` by 100 (`P6-10a`).

**A shared fees account for the commission.** One account would show the total commission at a
glance, but every sale at every hub would lock it, and all trades would queue on one row. Posting the
commission to the hub's own account, as its own entry kind, keeps the total readable from the ledger
and adds no lock.

**Pay sale proceeds and rewards straight into the wallet at commit.** No transit account would be
needed. It is the alternative of contract question 1 of the roadmap, which the owner has not
answered: proceeds would be spendable before the freighter arrives. With the transit account, the
choice is one settle rule and not a schema change, so the recommended default (paid on arrival) is
kept until the owner decides.

**Credit costs on buildings as a sink.** The roadmap proposed it on 2026-12-14 for the Trade Dock
and for upper building levels. The owner decided against it: credits are for trading.
