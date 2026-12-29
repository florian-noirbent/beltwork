# ADR-0016: The store, the VIP subscription and payments

- **Status:** Accepted
- **Date:** 2026-12-28
- **Amended:** 2026-12-29, section 1 (the stores of the phone apps)
- **Roadmap decision:** changes D8, which excluded any monetisation, and adds a queue to D4
- **Supersedes:** none
- **Superseded by:** none

## Context

Beltwork is to earn money. The owner decided what is sold, the prices, when the deal is offered and
that a player never leaves the game to pay. This record settles how the game takes a payment, what
it gives for one, and what must stay true of the economy.

## Decision

### 1. Two products

`gameconfig/shop.json` holds both:

- **The starter pack**, bought once: credits and a second set of the starting resources. It is
  unlocked by an objective and offered for a limited time. The time starts when the deal is first
  shown, is stored on the server (`shop_offers`), and does not start again. A checkout opened in
  time may be paid after it.
- **VIP**, a monthly subscription: constructions and upgrades that wait in a queue, a waiting trip
  for each mining rig, faster constructions and faster flights. Mining itself is no faster.

There is still one currency. Credits are not sold on their own, and nothing is priced in a premium
currency. A bought credit enters from the treasury with its own entry kind, `shop_grant`, a faucet,
so the measures of the economy can tell it apart.

**Amended 2026-12-29.** The phone apps sell the same two products through the stores of Apple and
Google ([ADR-0019](0019-app-store-purchases.md)). What this record says of Stripe is for the web.

### 2. Stripe's form inside the page, with Stripe as the seller

The payment form is Stripe's embedded page, in a frame of the game's own dialog. Card data never
touches the game, and no payment method that would send the player to another site is offered.
Stripe Managed Payments makes Stripe the seller of record: it handles the taxes, invoices and
disputes of each country, for a higher fee. It works with the embedded page and not with Stripe's
separate form fields.

Only the purchase's id goes to Stripe, never who the player is.

### 3. The signed event gives the goods

The browser is told that the form is done, and gives nothing. The webhook, whose signature is
checked on the raw body, applies the payment in one transaction under the station lock
([ADR-0003](0003-station-settlement.md)): it settles the station, delivers the goods and the
credits, writes the journal entry and marks the purchase paid. The purchase's status makes a second
delivery of the same event do nothing. A failure answers an error, and Stripe sends the event again.

The bought resources arrive even above the storage capacity, like every other delivery.

Stripe is never called while a lock or a transaction is held. A checkout past its end is asked
about, so a lost event does not lose a purchase.

For a subscription, the event only says that something changed. Its state is read again from Stripe,
because events arrive late and out of order. A revision number refuses an answer that is older than
the stored one.

### 4. VIP is one instant on the station

`stations.vip_until` is the end of the paid time. Only payment events write it. The simulation only
reads it, so a station that is simulated late gives the same result
([ADR-0001](0001-tick-less-event-simulation.md)). A job or a trip fixes its speed when it starts. A
queued job or trip starts at the exact instant the one before it ends, also after VIP ended, then at
the normal speed.

Stripe charges a renewal some time after the period ended, so VIP goes on for a few hours while a
renewal is due (`renewal_grace_hours`). A renewal that fails gives no time. Cancelling keeps the paid
time. A full refund ends VIP and the subscription at once. A refunded pack is not taken back, and cannot be bought again.

### 5. The queues

- A queued construction is paid when it is ordered and refunded in full when it is cancelled. It is
  checked against the station as it will be once the jobs before it are done. A job that a later one
  needs cannot be cancelled.
- A queued mining trip reserves nothing. Its launch makes the usual checks and the reservation of
  [ADR-0010](0010-mining-reservation.md). A trip that is refused then is dropped, and the journal
  says why.

### 6. Who can buy

A player with a saved account. A guest who loses the browser's session would lose what they paid
for, so the game asks them to save the account first.

### 7. Off by default

`SHOP_ENABLED` opens the store. While it is off, nothing is sold, but payment events are still
applied, a paid VIP goes on and can be cancelled. The API accepts no test key in production and no
live key anywhere else.

### 8. No refund once delivered

The owner's rule is the one of the app stores: a purchase that was delivered is not refunded, unless
it is defective, was not authorised, or the law gives the right. EU law gives a consumer 14 days to
withdraw, and an exception decides each product:

- **The starter pack** is digital content. The right ends with the delivery, but only when the buyer
  asked for it at once, acknowledged the loss, and got a confirmation of both.
- **VIP** is a service that runs for a month, so the right stays. A buyer who asked for an immediate
  start pays for the days they had.

So a box that is never ticked in advance asks for that statement, above Stripe's form on the same
screen. The form is locked until the box is ticked and the API has recorded the time
(`purchases.delivery_requested_at`). An email confirms the purchase and the statement. A buyer
withdraws by writing to the publisher, who refunds by hand: the owner wants no page for it.

The box is the game's own, since Stripe refuses `custom_text` with Managed Payments, and its own box
only accepts terms of service. The lock is in the page: a buyer who gets around it pays without the
statement, so they keep the 14 days, and the email says so.

Two things are not ours to decide. Link, Stripe's reseller, gives consumers in the EU and the UK 14
days to cancel in its own terms, which prevail over a stricter policy of the seller. And the
consumer authorities of the EU hold, without binding force, that in-game currency is not digital
content, so that unused credits stay refundable for 14 days; the app stores and large games do not
follow this.

### 9. A free daily gift

The owner added a free gift to the store on 2026-12-29: credits or a raw material worth 1,000 to 2,000
credits, once a day, reset at the same instant for every player.

- The first refinery unlocks it, like an objective unlocks a deal. A guest may take it: nothing was
  paid that could be lost.
- It does not depend on `SHOP_ENABLED`, so the store page also opens while nothing is sold, once the
  gift is unlocked.
- The API draws the gift when the player opens it, under the station lock, and keeps only the last
  one (`daily_gifts`). A second call in the same period answers the same gift and gives nothing.
- The day is computed from the clock at each call. No job runs at the reset (ADR-0001).
- Its credits are a faucet of their own kind, `daily_gift`.

## Consequences

- VIP gives an advantage in time. Its size shows in the leaderboards, and must be watched there.
- Purchases and subscriptions are records of payments: they outlive the player's account.
- The page's Content-Security-Policy allows Stripe's origins, only in a build that has a key.
- The settle locks the asteroids of the waiting trips after the station, in the order of ADR-0003.

## Alternatives considered

- **Stripe's hosted page.** The least work, but the player leaves the game.
- **Stripe's separate form fields.** They fit the game's look, but exclude Managed Payments, so the
  owner would have to declare taxes in each country.
- **A worker job per payment event.** It answers Stripe faster, but adds a second place where a
  payment can be stuck. Stripe already retries.
- **Weekly VIP.** The fixed part of the payment fee takes a much larger share of a small amount.
