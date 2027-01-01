# Beltwork

## A Cozy Automation & Trade Game in the Asteroid Belt

This document describes the game as designed, not the code as it stands. [`AGENT.md`](../AGENT.md) says what is built today, and the [roadmap](roadmap.md) records how the MVP was planned and built. The section "What the MVP Implements" below, and the notes marked **MVP** in the text, say which parts of this design the MVP has. Where a design decision of the roadmap (section 4, "Design Decisions") changes a statement of this document, a note under the statement names the decision by its id:

- **decided** means the owner has settled it. The note gives the rule that replaces the statement and the roadmap item that rewrites the text.
- **open** means the roadmap proceeds with a recommended default that the owner has not confirmed. The statement follows that default and changes if the owner decides otherwise.

## What the MVP Implements

Every item of the roadmap is merged (2026-12-16). The MVP is defined in section 2 of the roadmap, and its scope limits in section 15. Per section of this document:

| Section                          | In the MVP                                                                                                                                                                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 Cozy hard-SF                 | Built: power, heat, water and storage shape a station, and none of them destroys anything.                                                                                                                                                                        |
| 2.2 Automation as intent         | Partly: a factory runs one chosen blueprint continuously or for a number of batches, and runs alone while the player is away. There are no priority rules or rule editor (roadmap section 15).                                                                    |
| 2.3 Offline-friendly progress    | Built: every station is settled on request and woken by its own event, and a return opens with the "While you were away" summary.                                                                                                                                 |
| 2.4 Multiplayer without pressure | Built: two trading hubs, one run by Mars and one by the Moon, and the weekly shared contracts.                                                                                                                                                                    |
| 4 Core game loop                 | Built, every step: scan, mine, refine, assemble, then reinvest, sell at a hub or deliver to the Aldrin Cycler.                                                                                                                                                    |
| 5 Resources                      | Built, except rig heat, rig wear and advanced rigs, which wait (roadmap section 15).                                                                                                                                                                              |
| 6 Station                        | Built: the ten buildings of section 6.2, production, and the four limits of section 6.4. Crew mood is not in the MVP.                                                                                                                                             |
| 7.1 to 7.5 Market and economy    | Built: hubs with stock-driven prices, freighter trips priced at commit, the ledger with its faucets and sinks, and the weekly contract with the Aldrin Cycler, its leaderboard and the reputation it gives. There are no goods that only hubs sell (section 7.3). |
| 7.6 Long-term purpose            | Not in the MVP.                                                                                                                                                                                                                                                   |
| 8 Multiplayer design             | Built: no PvP, the contract leaderboards, the leaderboard of all players and the world chat.                                                                                                                                                                      |
| 9.1 Parallel tracks              | Station capability only. Automation sophistication and reputation wait (roadmap section 15).                                                                                                                                                                      |
| 9.2 The first session            | Built: the objective list of the station's sidebar.                                                                                                                                                                                                               |
| 10 Tone and visual style         | Partly: a calm, readable interface with generated icons and backgrounds, and canvas scenes for the station and the map, on which rigs, freighters and the cycler move along their paths.                                                                          |

---

## 1. High Concept

**Beltwork** is a cozy, idle-friendly automation game set in the asteroid belt, inspired by hard science fiction but presented with cartoon-style, comforting visuals.

The player runs a growing industrial space station, harvesting resources from asteroids, processing them through factories, and selling or reinvesting the results. Progress continues while offline.

There is no combat, no punishment, and nothing to lose — only opportunities to improve efficiency, specialization, and influence within a shared economy.

---

## 2. Core Pillars

### 2.1 Cozy Hard-SF

- Realistic constraints (power, heat, logistics)
- Friendly visuals and readable UI
- Calm pacing, no sudden failures

### 2.2 Automation as Intent

- Players define priorities, not code
- Systems run themselves when the player is away
- Optimization is optional, not mandatory

### 2.3 Offline-Friendly Progress

- Continuous simulation
- Short play sessions encouraged
- Long-term planning rewarded
- A return after an absence opens with a summary of what the station did meanwhile

### 2.4 Multiplayer Without Pressure

- A shared economy: players affect each other through the prices of the trading hubs and through shared contracts, never by trading with each other
- No real-time requirements
- Mars and the Moon run the trading hubs, so a player can always trade, even when no other player is online

---

## 3. Setting & Fiction

The game takes place in the asteroid belt, where independent operators maintain industrial stations supporting humanity’s outer expansion.

Your station is remote, fragile, and self-sustaining — one small node in a larger economic system. You are not a conqueror, but a caretaker, engineer, and organizer.

Mars and the Moon are the belt's customers. They run the trading hubs where stations buy and sell, and every week they order advanced materials. The link between the belt and the planets is the Aldrin Cycler, a vessel that crosses the belt once a week and collects what the stations deliver.

---

## 4. Core Game Loop

1. Scan for new asteroids
2. Deploy mining rigs to extract resources
3. Process materials through station factories
4. Assemble components
5. Decide: reinvest, sell at a trading hub, or deliver to the Aldrin Cycler

Players return to reports, stockpiles, price changes at the hubs, contract progress, and new opportunities.

---

## 5. Resources

### 5.1 Mining Rigs

Mining rigs are semi-autonomous industrial units deployed to asteroids. They combine extraction, first-pass processing, and transport into a single abstraction.

Mining rigs:

- Operate continuously while deployed
- Convert asteroid mass into usable resources
- Accumulate heat and wear over time

> **MVP:** rig heat and rig wear are not simulated (roadmap section 15). A rig's only cost is the power the mining docks draw while it is out.

What a rig brings back is fixed when it launches (decision D15, ADR-0010):

- The rig reserves its haul on the asteroid when it leaves: as much as its cargo holds, or what is left if that is less. The reserved units leave the asteroid at once.
- One rig mines an asteroid at a time, for all players (decided by the owner on 2026-12-29, ADR-0017). A station has at most one rig at an asteroid. A rig that arrives while another player's rig mines gives its reservation back and comes home empty; the first to arrive mines. The map says until when an asteroid is occupied. A launch at an asteroid with no unreserved unit left is refused.
- A recall brings the rig home with what it has mined so far, and the part not yet mined goes back to the asteroid.
- A rig is sent only to an asteroid the player has scanned, and a scan reaches only the asteroids within the range of the station's scanner (decision D18). A scan is a snapshot: it shows the units left when it was taken, and a scan once taken stays valid.
- The rig mines at a rate also fixed when it leaves: the rig's mining speed, raised by the level of the mining docks and by the asteroid's yield. Better docks or a richer asteroid fill the cargo sooner; better docks also send out rigs that carry more, which counts from the next launch. An upgrade of the docks applies to the rigs launched after it.

Advanced rigs unlock better efficiency, reduced waste, and improved autonomy.

> **MVP:** there is one kind of rig. The mining docks level sets how many rigs can be out at once, how fast they mine and how much each carries: the first trips are small and fast, and the cargo grows with every level (decided by the owner on 2026-12-22).

### 5.2 Standardized raw Resources (MVP)

- **Water** – life support, fuel processing, cooling
- **Metals** – structural materials (iron, aluminium abstractions)
- **Conductors** – electrical and electronic materials (copper, gold abstraction)
- **Carbon Materials** – plastics, composites, chemicals

### 5.3 Asteroid Properties

Asteroids **properties** that influence mining output:

- Composition: the share of each resource in the haul
- Distance: the flight time each way
- Size: the units left, which cap the haul
- Yield: a multiplier of the mining rate, so a rig fills its cargo sooner at a richer asteroid

The belt is shared and renews itself: when a launch takes the last units of an asteroid, a new
asteroid appears elsewhere in the belt, so the number of asteroids with units left stays the same.
Asteroids drift slowly, each in its own random direction at its own speed
(`drift_speed_units_per_hour` of `gameconfig/map.json`), and one that leaves the map comes back in on
the opposite side. The map shows the direction and the speed of a selected asteroid. So asteroids
leave and enter a station's scan range over days. An asteroid already scanned can still be mined
after it has left the range. A rig's flight time is fixed when it leaves.
A new station starts with at least five asteroids with units left within reach of a first scanner.
After that the belt only makes sure that there is one, and adds it when there is none
(`station_scan_guarantee` of `gameconfig/map.json`, roadmap item `P5-04`). A new station also starts away from the borders and the
corners of the map (`station_spawn_rules.min_border_distance`), so little of its scan range is lost
outside.

A station with Station Thrusters can move ([ADR-0020](adr/0020-station-drift.md)). The player drags it to
a place on the map, and it drifts there at a few units an hour, over days: closer to a hub, to the path of the
cycler or to a richer part of the belt. It burns water and makes heat on the way, and waits where the
water runs out until more comes in. A course ends at a free place away from the border, the hubs and the
other stations, at most 7 days away, so an absent player's station never ends in a corner or in a pile.
Unlike an asteroid, a station never leaves the map.

A station whose player has not connected for 30 days leaves the map and frees its place
(`inactive_stations.hide_after_days`). When the player comes back, the station does too, at the closest
free place to its old one, and the player is told if it moved. Nothing else is lost.

---

## 6. Station

### 6.1 Station Role

The station is the main screen of the game for the player. For the MVP it is represented as:

- a list of building levels
- an inventory (materials and components)
- state (power, heat, water and storage, crew mood)

Crew mood has no rules yet and is not part of the MVP (roadmap section 15).

### 6.2 Station Buildings

Each building has a level that can be upgraded individually. There is no station level: a building's level is capped by its own maximum level and by the levels of the buildings it requires (decision D5, [ADR-0005](adr/0005-construction-rules.md)). Life support adds a further cap on factories (`P4-05`): no factory can be upgraded above the level of life support, so a level 3 refinery needs life support at level 3. The cap reads the level only, so dry life support still allows its level.

Constructing a building and upgrading it cost resources and time, and both grow with the level. From a middle level on, an upgrade also costs station parts, the assembler's advanced product, which the Ares Freight Depot also sells (`P3-09`): today level 5 of every building but storage, and level 6 of storage. A station can always make its first station parts before it needs any. Credits are never a building cost. A station runs one construction job at a time, whether it constructs a new building or upgrades a built one (decision D4). A running construction or upgrade may be cancelled before it finishes, and its full cost comes back: a cancelled construction frees its slot, and a cancelled upgrade leaves the building at its level.

- Fusion reactor - produce power for all other buildings - consume water at a constant rate - level up: more power. Without water it still supplies a smaller baseline that always covers the buildings other than the factories with one rig out, so a lack of power never keeps a station whose owner was away from sending a rig for water (decision D17)

- Storage - station inventory - level up: more space. Above capacity, nothing is lost: deliveries still arrive, but factories wait and no rig can be launched until the station is back within capacity (decision D7). Goods can be discarded for nothing to make room, so a station full of goods that no hub buys is never stuck

- Life support - caps the level of every factory at its own level (`max_factory_level_gate`, 1 plus 1 per level) - consume water at a constant rate (0.001 per second today), from the same water as the reactor. Without water it holds every factory at its slowest speed (the efficiency floor, a quarter of full speed today), whatever the power and heat, and stops nothing; the cap is unchanged (decision D17)

- Scanner and survey - scans the asteroids within its range, revealing their composition, yield and units left; a rig can be sent only to an asteroid the player has scanned - level up: longer scan range. Every player sees every asteroid of the shared belt, so the scanner decides what a player knows and where they can mine, not which asteroids exist (decision D18)

- Refinery (factory) - convert materials into components - level up: faster cycles and more output per cycle - consume energy - requires life support and radiators, so that no refinery starts without cooling

- Assembler (factory) - convert component into advanced components - level up: faster cycles - consume energy

- Mining Docks - send mining operation - Level up: Increase the max mining rig, the cargo of each rig and mining efficiency; a level that adds a rig slot also costs rig kits, the assembler's first product - consume power while a rig is out, and more for each active rig. Whether a launch needs the power to carry the docks and its rig is a config rule, `launch_power_check` (decision D34, decided by the owner on 2026-12-15), and the balancing pass (`P7-12`) decided that it does

- Station Thrusters - drift the whole station slowly to another place on the map, for water and heat - level up: faster
- Trade Dock - sends freighters to the trading hubs and to the Aldrin Cycler - level up: more freighters, lower commission (down to a floor), and from a set level deliveries to planetary contracts (section 7.4)

  > **D22, built by `P6-07`.** A station needs a Trade Dock to trade, and the dock provides the freighters and sets the commission ([ADR-0009](adr/0009-hub-markets.md), section 7). `buildings.json` gives its freighter (cargo and speed), and at each level the number of freighters that can fly at once and the commission rate on sales, which never rises with the level. The commission of a sale is never below `min_commission_rate` of `hubs.json` (section 7.3). Like every building, it costs resources and time, never credits. It is not part of the starting station, and its first level is cheap enough to build in the first session, after the refinery. The owner confirmed the choice on 2026-12-16.

- Radiators - remove the station's heat - level up: more cooling. When the station makes more heat than they remove, the factories slow down. Nothing stops (decision D6)

### 6.3 Production

The refinery and the assembler are the station's factories. They run blueprints: recipes that turn whole units of inputs into whole units of outputs over a cycle time. The rules are recorded in [ADR-0006](adr/0006-factory-jobs.md), and the blueprints are listed in `gameconfig/blueprints.json`.

- A factory runs one blueprint at a time and has no queue of orders.
- The player picks the blueprint and how long it runs: continuously until stopped, or for a fixed number of batches. Any blueprint can run either way. A blueprint may need a minimum factory level.
- A job runs in cycles. A cycle takes all its inputs from the station inventory when it starts and adds its outputs when it ends. The next cycle starts at once if it can.
- A cycle that cannot start waits, and the factory shows why: its inputs are missing, or storage is full. It starts by itself as soon as the reason is gone. Nothing is lost while it waits.
- Low power, too much heat or no water does not stop a factory. It makes new cycles slower (section 6.4).
- Levels make cycles faster. Refinery levels also raise the output of each cycle. The fraction of a unit that this gives is carried from cycle to cycle, so a refinery above level 1 sometimes adds one unit more. The fraction left when a job ends or is stopped is dropped.
- A factory keeps producing while it is being upgraded, at its old level. The new level applies from the next cycle.
- Stopping a job returns the inputs of the cycle that was running. The cycle's outputs are not produced.
- Production continues while the player is away, with the same result as if the player had watched.

### 6.4 Power, Heat, Water and Storage

These four limits decide what a station can run at full speed. They never destroy anything and never stop anything that is running. The rules are recorded in [ADR-0007](adr/0007-station-constraints.md).

- Every building draws power and makes heat. A building that works draws and heats more: a factory while it runs a cycle (how much depends on the blueprint), the mining docks while a rig is out (they draw more power with each rig out), and the reactor while it has water.
- The reactor generates power and the radiators remove heat. When the station needs more power than it generates, or makes more heat than it removes, its factories run slower in proportion to the shortfall, down to a floor, so a factory always finishes its cycle. The larger of the two shortfalls sets the speed.
- The speed of a cycle is fixed when it starts. A change of power or heat applies from the next cycle.
- The reactor and life support burn water all the time. Without water the station keeps a baseline of power and its factories run at the floor, until water arrives again. Power never keeps the station from sending one rig to fetch it, though, while the launch check of decision D34 is on, it may refuse a dry station a second rig.
- Storage capacity is a volume. When the station holds more than its capacity, nothing is lost, but factories wait and no new rig can leave. As soon as the station is back within capacity, the factories start again by themselves, even when it is the burning of water that brought it back.
- The station screen shows power generation against demand, heat against cooling, water, and storage use against capacity, and a slow factory names its reason: low power, too hot, or no water.
- The first values pace these limits for the first days of play: the radiators built in the first session cool one running factory, a second factory needs more radiators, the water that the first session leaves keeps the reactor and life support running for a night of at least eight hours, and storage holds about forty loads of docks at its own level. The targets and the values that meet them are in `gameconfig/README.md`, and the balancing pass may replace them.

---

## 7. Market & Economy

### 7.1 Resource Flow

1. Asteroids are a renewable source of raw materials.
2. Players refine and assemble raw materials into advanced items.
3. Players spend advanced items to upgrade their station, or deliver them to planetary contracts (7.4).

Credits are for trading only. Buildings cost resources, never credits.

### 7.2 Trading Hubs

Trading hubs are NPC trading posts on the map, run by Mars or the Moon. Each hub lists the commodities it trades, with its own stock and its own prices, so the same commodity costs a different amount at each hub. Players never trade with each other: every trade is between one station and one hub.

- **Prices follow the stock.** When players sell a commodity to a hub, its stock rises and its price falls. When they buy, the stock falls and the price rises. A large trade moves the price as it goes, so it gets a worse average price than a small one, and splitting it into parts gains nothing. A hub buys for a little less than it sells (the spread), so buying and selling back the same goods always loses.
- **Full and empty.** A hub stops buying a commodity when its stock is full, and stops selling it when its stock is empty. A trade that does not fit is refused, and the player is told the largest quantity that fits.
- **Stock does not drift.** It changes only when players trade, never with time.
- **Freighter trips.** A station trades with a hub by sending a freighter from its Trade Dock. The trip takes time, longer for a hub that is farther away. The price is fixed when the freighter leaves, and other players' trades cannot change it afterwards. The price shown before is an estimate, and the player sets the worst price they accept. A trip cannot be recalled: a mistake is undone by the opposite trade.

  > **D19, open.** The price is fixed when the freighter leaves (the commit), not when it arrives. [ADR-0009](adr/0009-hub-markets.md) records it. That a trip cannot be recalled is decided (D20).

- **When goods and credits arrive.** Sold goods leave the station when the freighter leaves, and the credits reach the wallet when it arrives at the hub. Bought goods are paid when the freighter leaves and reach the station when it is back.

  > **D11, open in part.** That trading takes a freighter trip is decided. Paying sale proceeds when the freighter arrives, rather than when it leaves, is a recommended default that the owner has not confirmed (roadmap section 4, contract question 1).

- **Hauling.** A player can buy at one hub and sell at another, in two separate trips. No special tuning applies to this.
- Guests can trade.
- A hub adds no goods to the game and removes none. It holds its starting stock and what players sold to it, and sells it back.

### 7.3 Currency Faucets and Sinks

Credits enter the game through sales to hubs and planetary contracts. A new player starts with none (the config can set a starting grant). Because hub stock does not drift, sales to a hub can only pay out a bounded total, so planetary contracts are the ongoing faucet.

Credits leave the game through:

- the bid/ask spread and the sales commission at hubs. The Trade Dock lowers the commission, but never below a floor of a few percent;

  > **D22, decided on 2026-12-15 for the floor.** The owner made the floor a config value: `min_commission_rate` in `hubs.json`, added by `P6-07`. The commission of a sale is the larger of the Trade Dock level's rate and this floor, and the balancing pass (`P7-12`) set the floor to 3 percent, which the Trade Dock's own rate reaches at its highest level ([ADR-0009](adr/0009-hub-markets.md), section 7).

- a few hub-exclusive goods, made by Mars or the Moon, that upper upgrades need and players cannot produce. Players buy them with credits at the hubs.

  > **D8, decided on 2026-12-15 for these goods.** The owner made them a config choice: a hub commodity whose `hub_buys` is false is sold by the hub and never bought (`P6-12`), and a resource that no recipe makes and no asteroid holds can be listed that way. The balancing pass (`P7-12`) decided that the first iteration has none: hub stock does not drift, so such a good would run out, and upper upgrades cost station parts instead. `gameconfig/README.md` states the reason and what would make such goods work ([ADR-0009](adr/0009-hub-markets.md), section 1).

The spread alone is not enough: it scales with trade volume, not with income, so a self-sufficient player barely pays it.

**Measurement.** Every ledger entry kind is tagged as a faucet, a sink or a transfer. The game tracks money supply per active player, faucet and sink totals by kind, and money velocity. The starting target is sinks at 80 to 100% of faucets over a trailing 7 days.

> **D8, decided on 2026-12-15 for the target.** The target is a config value, not a fixed rule: the optional `sink_faucet_target` of `contracts.json` (`P6-14`). The balancing pass (`P7-12`) set it to 40 to 100 percent, because the sinks of the present rules cannot reach 80 percent in a steady state (`gameconfig/README.md`), and the economy harness (`P7-06`) and the final balance pass (`P8-08`) measure the ratio against it ([ADR-0008](adr/0008-currency-and-ledger.md)). Credits are for trading and are not a building cost (decided on 2026-12-14), so without enough of the configurable sinks the money supply grows with the contract rewards. On 2026-12-22 the owner confirmed that credits are only for hub trading, and the target was removed from the config.

### 7.4 Planetary Contracts (Mars and Moon)

Every week one of Mars and the Moon, in turn, asks for advanced materials, the most refined goods a station assembles (rig kits and station parts). Stations fly them to the Aldrin Cycler, and they are used up. A contract is both the main item sink (delivered goods leave the game) and the main money faucet.

- **Late game.** A station can deliver once its Trade Dock reaches a set level. New players focus on station upgrades first, and the game shows them no contracts until then.

  > **D30, open in part.** That contracts are late game is decided. The gate at a Trade Dock level is a recommended default; the balancing pass (`P7-12`) set it to level 5, the first level of the Trade Dock that costs station parts ([ADR-0011](adr/0011-delivery-contracts.md)).

- **Aldrin Cycler.** Contract deliveries go to the Aldrin Cycler, one vessel per week that crosses the map in a straight line from one side to the opposite side, on a new random path every week. There is one cycler per week. Freighters fly to intercept it, so the stations near the path have the short trips that week, and the trip length changes as the cycler moves. A trip that cannot reach the cycler before it leaves the map is refused, and each station sees the last moment it can still deliver. A trip goes either to a hub or to the cycler, never both.

  > **D26 and D31, open in part.** The owner decided the cycler and its random straight path between opposite sides. Three rules of this paragraph are recommended defaults that the owner has not confirmed (roadmap section 4, contract questions 4 to 6): one cycler per week, the refusal of a trip that cannot reach the cycler in time, and a trip that goes to a hub or to the cycler but not to both.

- **Weekly.** One contract is open at a time, for a week, with a large demand sized to take most of the week to complete.
- **Shared.** A contract is public to all players. Anyone can contribute until the demand is reached.
- **Reserved at commit.** A delivery counts against the remaining demand when the freighter leaves, the same way hub stock moves at commit. A delivery larger than what is left is refused, and the player is told how many units still fit, so no cargo arrives at a full contract.

  > **D26, open.** Counting a delivery at the commit is the recommended default. The alternative counts it on arrival, where several freighters can aim at the last units and all but one arrive at a filled contract.

- **Self-balancing.** Each contract is tuned from the previous contract of the same issuer and resource. The reward per unit carries over from one to the next, and the amount is what the week's budget buys at that reward (`amount = weekly budget / reward per unit`), so the credits a contract can issue in a week are known when it opens.
  - a contract filled in the last 15% of the week is on target and repeats unchanged;
  - a contract filled earlier lowers the reward, and so raises the amount, in proportion to how early it was filled;
  - a partial contract raises the reward, and so lowers the amount, to match what players delivered;
  - each weekly step changes the reward by at most a factor of 1.25, up or down (**D27, open**: the bound of 1.25 is a recommended default; the 15% band and the range of 0.5× to 2× are decided);
  - the reward always stays between 0.5× and 2× the base value.
- **Scaled by players.** `weekly budget = base value × daily active users`, counted from the days each player connected. Guests are not counted.

  > **D27 and D32, open in part.** That the daily active users multiply the base value, and that they are counted from each player's last connection date, are decided. Three points are recommended defaults: that the players multiply a budget in credits and not the reward per unit (the roadmap's reading of "base value"), that guests are not counted, and that any authenticated request counts as a connection (roadmap section 4, contract questions 2 and 3).

- **Reward.** The reward per unit is fixed for the whole week and is the same for every player and every unit, and no commission is taken. It is paid when the freighter meets the cycler (**D26, open**: paying when the freighter meets the cycler rather than when it leaves is a recommended default, roadmap section 4, contract question 1).
- **Unfilled demand lapses.** At the end of the week the part of a contract that nobody delivered is dropped, and nobody is penalised. Goods made for it stay in the station.

  > **D29, open.** That unfilled demand lapses is a recommended default, implied by the owner's rule that a partial contract is followed by a smaller, better paid one ([ADR-0011](adr/0011-delivery-contracts.md)).

- **No limit per player.** Anyone can deliver as much as the demand that is left.
- **Leaderboard.** Each contract shows a participation leaderboard, ranked by units delivered.
- **Reputation.** Each credit that a contract pays gives a point of reputation with the issuer, Mars or the Moon. Points stay for good and count on the leaderboard of all players. When the week ends, the best fifth of the contributors, at least one, get half of their points again ([ADR-0022](adr/0022-one-contract-a-week-and-reputation.md)).

### 7.5 Selling vs Keeping

A finished good has three uses:

- **Selling** at a hub provides credits and moves that hub's price.
- **Delivering** to a planetary contract provides credits, reputation and a place on the contract's leaderboard, and uses the goods up.
- **Keeping** enables station upgrades, specialization, and autonomy.

There is no single optimal choice.

### 7.6 Long-Term Purpose (Post-MVP)

Beyond station upgrades, resources gain purpose without combat, in this order of priority:

1. **Belt megaprojects.** Server-wide deliveries toward shared infrastructure (a relay, a shipyard, a new hub), with progress tiers, no fail state and no ranking.
2. **Faction reputation.** Standing with Mars and the Moon earned through contracts, unlocking blueprints, contract perks and cosmetics.
3. **Boost consumables.** Goods that give a timed bonus above baseline. Running out only returns the station to baseline.
4. **Research tree.** Research that consumes goods to unlock new buildings and recipes.
5. **Cosmetics and station customisation.** A voluntary credit sink.

Players already help each other with help crates: goods sent for free, for belt reputation ([ADR-0023](adr/0023-help-crates.md)).

Outposts, player-to-player contracts and prestige resets are possible later, but fit the pillars less well.

---

## 8. Multiplayer Design

### 8.1 No Direct PvP

- No combat
- No sabotage
- No loss caused by other players

### 8.2 Indirect Interaction

Players never trade with each other. They interact through:

- the prices of the trading hubs, which every trade moves for everyone (section 7.2);
- the shared planetary contract of the week, which all players fill together (section 7.4);
- the participation leaderboard of each contract;
- the leaderboard of all players, which counts reputation, and credits, goods and buildings at fixed
  base values, never at hub prices, so that no player can move a rank by moving a price;
- competing supply chains and the shared asteroid belt;
- the world chat, one conversation that every player, a guest too, can read and write in from any
  page. A player can report a message and block its author.

---

## 9. Progression

### 9.1 Parallel Tracks

**Station Capability** – scale, throughput, autonomy

**Automation Sophistication** – more rules, smarter prioritization

**Reputation & Identity** – known supplier, specialist producer, economic backbone

> **MVP:** station capability is the track the MVP has: building levels, more rigs and freighters, faster factories. Automation sophistication and reputation are not in the MVP (roadmap section 15).

Stations feel unique over time.

### 9.2 The First Session

A new player is guided by a short list of objectives in the station's sidebar, not by a tutorial that blocks the game: send a mining rig, build life support and the radiators that the refinery requires, build the refinery and refine metal plates, upgrade a building, build a Trade Dock, sell goods at a hub, and upgrade the station further. Each objective says how to do it with what the screen shows, and it is done as soon as the station's journal records it, in any order. The list leads to station upgrades, with a sale at a hub as the way to turn a surplus into credits. Contracts are late game, so no objective names one (decision D30). Once every objective is done, a second list, "Unlock contracts", takes its place: the steps from there to the Trade Dock level that opens the contracts. It goes away when they open. Both lists are in `gameconfig/objectives.json` (roadmap item `P8-01`).

---

## 10. Tone & Visual Style

- Cartoon proportions
- Soft colors
- Friendly UI
- Calm animations

Despite realistic constraints and hard-SF inspired systems, the game should feel safe, warm, and thoughtful.

---

## 11. Player Experience Goals

The player should feel calm, clever, and curious about long-term outcomes. A typical session lasts 5–15 minutes.

---

## 12. What Beltwork Is Not

- Not a combat game
- Not a clicker
- Not a real-time competitive MMO

The game has a store for real money ([ADR-0016](adr/0016-store-and-vip.md)): one starter pack and a
VIP subscription that saves time. It sells no premium currency and no power over other players. It also
gives a small free gift every day, from the first refinery on.

---

## 13. One-Sentence Pitch

Beltwork is a cozy, idle-friendly space station game where you manage asteroid resources, and shape a shared economy at your own pace.
