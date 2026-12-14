# Beltwork

## A Cozy Automation & Trade Game in the Asteroid Belt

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

### 2.4 Multiplayer Without Pressure

- Shared markets and economy
- No real-time requirements
- NPCs fill the market (Mars and Moon) when players are scarce

---

## 3. Setting & Fiction

The game takes place in the asteroid belt, where independent operators maintain industrial stations supporting humanity’s outer expansion.

Your station is remote, fragile, and self-sustaining — one small node in a larger economic system. You are not a conqueror, but a caretaker, engineer, and organizer.

---

## 4. Core Game Loop

1. Scan for new asteroids
2. Deploy mining rigs to extract resources
3. Process materials through station factories
4. Assemble components
5. Decide: reinvest or sell on the open market

Players return to reports, stockpiles, market changes, and new opportunities.

---

## 5. Resources

### 5.1 Mining Rigs

Mining rigs are semi-autonomous industrial units deployed to asteroids. They combine extraction, first-pass processing, and transport into a single abstraction.

Mining rigs:

- Operate continuously while deployed
- Convert asteroid mass into usable resources
- Accumulate heat and wear over time

Advanced rigs unlock better efficiency, reduced waste, and improved autonomy.

### 5.2 Standardized raw Resources (MVP)

- **Water** – life support, fuel processing, cooling
- **Metals** – structural materials (iron, aluminium abstractions)
- **Conductors** – electrical and electronic materials (copper, gold abstraction)
- **Carbon Materials** – plastics, composites, chemicals

### 5.3 Asteroid Properties

Asteroids **properties** that influence mining output:

- Composition
- Distance
- Size

## 7. Station

### 7.1 Station Role

The station is the main screen of the game for the player. For the MVP it is represented as:

- a list of building levels
- an inventory (materials and components)
- state (energy, heat, crew mood)

### 7.3 Station buildings

each property is a level that can be upgraded individually, capped by the station level itself

- Fusion reactor - produce energy for all other buildings - consume water

- Storage - station inventory - level up: more space

- Life support - enable factories upgrade - consume water

- scanner and survey  - list asteroids, probe for composition - level up: rare asteroid

- Reffinery (factory) - convert materials into components - Level up: efficiency - consume energy

- Assembler (factory) - convert component into advanced components - level up: speed - consume energy

- Mining Docks - send mining operation - Level up: Increase the max mining rig and mining efficiency - consume energy for each active rig

- Trade Dock - sends freighters to the trading hubs - level up: more freighters, lower commission (down to a floor)

- radiators - reduce the station heat overtime, when the station overheat the factories stop

---

## 9. Market & Economy

### 9.1 Resource Flow

1. Asteroids are a renewable source of raw materials.
2. Players refine and assemble raw materials into advanced items.
3. Players spend advanced items to upgrade their station, or deliver them to planetary contracts (9.4).

Credits are for trading only. Buildings cost resources, never credits.

### 9.2 Trading Hubs

Trading hubs are NPC trading posts on the map, run by Mars or the Moon. Each hub lists the commodities it trades, with its own prices and stock.

- A station trades with a hub by sending a freighter from its Trade Dock. The price is fixed when the freighter leaves, and a trip cannot be recalled.
- Hub volumes are consistent: stock does not drift over time. It changes only when players trade.
- A hub stops buying a commodity when its stock reaches `max_stock`, and stops selling it when its stock reaches 0.
- A player can buy at one hub and sell at another, in two separate trips. No special tuning applies to this.
- Guests can trade.
- The hubs virtually do not add or remove items from the game. They move goods between players over time.

### 9.3 Currency Faucets and Sinks

Credits enter the game through a small starting grant, sales to hubs and planetary contracts. Because hub stock does not drift, sales to a hub can only pay out a bounded total, so planetary contracts are the ongoing faucet.

Credits leave the game through:

- the bid/ask spread and the sales commission at hubs. The Trade Dock lowers the commission, but never below a floor of a few percent;
- a few hub-exclusive goods, made by Mars or the Moon, that upper upgrades need and players cannot produce. Players buy them with credits at the hubs.

The spread alone is not enough: it scales with trade volume, not with income, so a self-sufficient player barely pays it.

**Measurement.** Every ledger entry kind is tagged as a faucet, a sink or a transfer. The game tracks money supply per active player, faucet and sink totals by kind, and money velocity. The starting target is sinks at 80 to 100% of faucets over a trailing 7 days.

### 9.4 Planetary Contracts (Mars and Moon)

Mars and the Moon post delivery contracts for advanced materials, delivered to the Aldrin Cycler. A contract is both the main item sink (delivered goods leave the game) and the main money faucet. Contracts are late game: new players focus on station upgrades first.

- **Aldrin Cycler.** Contract deliveries go to the Aldrin Cycler, a ship that crosses the map once a week on a random straight trajectory from one side to the opposite side. There is one cycler per week, shared by the Mars and Moon contracts. Freighters fly to intercept it, so the trip length changes over the week and favours different stations at different times. A trip that cannot reach the cycler before it leaves the map is refused. A trip goes either to a hub or to the cycler, never both.
- **Weekly.** Each contract is requested weekly, with a large demand sized to take most of the week to complete.
- **Shared.** A contract is public to all players. Anyone can contribute until the demand is reached.
- **Reserved at commit.** A delivery counts against the remaining demand when the freighter leaves, the same way hub stock moves at commit. A delivery larger than what is left is trimmed or refused, so no cargo arrives at a full contract.
- **Self-balancing.** Each contract is tuned from the previous identical contract. The reward per unit carries over from week to week, and the amount is what the week's budget buys at that reward (`amount = weekly budget / reward per unit`), so the credits a contract can issue in a week are known when it opens.
  - a contract filled in the last 15% of the week is on target and repeats unchanged;
  - a contract filled earlier lowers the reward, and so raises the amount, in proportion to how early it was filled;
  - a partial contract raises the reward, and so lowers the amount, to match what players delivered;
  - each weekly step changes the reward by at most a factor of 1.25, up or down;
  - the reward always stays between 0.5× and 2× the base value.
- **Scaled by players.** `weekly budget = base value × daily active users`, counted from the days each player connected. Guests are not counted.
- **Leaderboard.** Each contract shows a participation leaderboard. For the MVP the leaderboard is all there is. After the MVP, top contributors earn perks.

### 9.5 Selling vs Keeping

Selling provides currency, reputation, and market influence. Keeping resources enables station upgrades, specialization, and autonomy. There is no single optimal choice.

### 9.6 Long-Term Purpose (Post-MVP)

Beyond station upgrades, resources gain purpose without combat, in this order of priority:

1. **Belt megaprojects.** Server-wide deliveries toward shared infrastructure (a relay, a shipyard, a new hub), with progress tiers, no fail state and no ranking.
2. **Faction reputation.** Standing with Mars and the Moon earned through contracts, unlocking blueprints, contract perks and cosmetics.
3. **Boost consumables.** Goods that give a timed bonus above baseline. Running out only returns the station to baseline.
4. **Research tree.** Research that consumes goods to unlock new buildings and recipes.
5. **Cosmetics and station customisation.** A voluntary credit sink.

Outposts, player-to-player contracts and prestige resets are possible later, but fit the pillars less well.

---

## 10. Multiplayer Design

### 10.1 No Direct PvP

- No combat
- No sabotage
- No loss caused by other players

### 10.2 Indirect Interaction

Players interact through shared markets, competing supply chains, infrastructure demand, market fluctuations, and leaderboards.

---

## 11. Progression

### 11.1 Parallel Tracks

**Station Capability** – scale, throughput, autonomy

**Automation Sophistication** – more rules, smarter prioritization

**Reputation & Identity** – known supplier, specialist producer, economic backbone

Stations feel unique over time.

---

## 12. Tone & Visual Style

- Cartoon proportions
- Soft colors
- Friendly UI
- Calm animations

Despite realistic constraints and hard-SF inspired systems, the game should feel safe, warm, and thoughtful.

---

## 13. Player Experience Goals

The player should feel calm, clever, and curious about long-term outcomes. A typical session lasts 5–15 minutes.

---

## 14. What Beltwork Is Not

- Not a combat game
- Not a clicker
- Not a real-time competitive MMO

---

## 15. One-Sentence Pitch

Beltwork is a cozy, idle-friendly space station game where you manage asteroid resources, and shape a shared economy at your own pace.

